/**
 * mindclip-workflows v1.2.1
 *
 * Proactive agent workflow trigger & multi-channel notification bridge.
 * Flow:
 *   MindClip dictation -> Notion page -> POST /webhooks/notion
 *   -> fetch page text from Notion API
 *   -> log to Workflow Queue DB (if NOTION_WORKFLOW_DB_ID is set)
 *   -> notify configured channels in parallel (zero-account ntfy.sh + optional Telegram)
 *   -> if neither is configured: runs cleanly in Notion-only mode with a page comment.
 *   -> action buttons (ntfy HTTP actions or Telegram inline buttons)
 *      call POST /actions/:action/:pageId or POST /webhooks/telegram
 *      to post a status comment back to Notion.
 */

const NOTION_API_VERSION = "2025-09-03";
const VERSION = "1.2.1";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      const channels = getConfiguredChannels(env);
      return jsonResponse({
        service: "mindclip-workflows",
        version: VERSION,
        status: "ok",
        mode: channels.length ? `notion+${channels.join("+")}` : "notion-only",
        channels,
        endpoints: [
          "POST /webhooks/notion",
          "POST /webhooks/telegram",
          "POST /actions/:action/:pageId",
        ],
      });
    }

    if (request.method === "POST" && url.pathname === "/webhooks/notion") {
      return handleNotionWebhook(request, env, url.origin);
    }

    if (request.method === "POST" && url.pathname === "/webhooks/telegram") {
      return handleTelegramWebhook(request, env);
    }

    if (request.method === "POST" && url.pathname.startsWith("/actions/")) {
      return handleActionCallback(request, env, url.pathname);
    }

    return new Response("Not Found", { status: 404 });
  },
};

function getConfiguredChannels(env) {
  const channels = [];
  if (env.NTFY_TOPIC) channels.push("ntfy");
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) channels.push("telegram");
  return channels;
}

async function handleNotionWebhook(request, env, origin) {
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  // 1. One-time Notion webhook verification handshake
  if (body.verification_token) {
    console.log("NOTION_VERIFICATION_TOKEN:", body.verification_token);
    let ntfy_sent = false;
    if (env.NTFY_TOPIC) {
      const server = (env.NTFY_SERVER || "https://ntfy.sh").replace(/\/$/, "");
      const headers = {
        Title: "Notion Verification Token",
        Tags: "key",
      };
      if (env.NTFY_TOKEN) {
        headers.Authorization = `Bearer ${env.NTFY_TOKEN}`;
      }
      const res = await fetch(`${server}/${encodeURIComponent(env.NTFY_TOPIC)}`, {
        method: "POST",
        headers,
        body: String(body.verification_token),
      }).catch((err) => {
        console.error("ntfy verification token send failed:", err);
        return null;
      });
      ntfy_sent = Boolean(res?.ok);
      if (res && !res.ok) {
        console.error("ntfy verification token send failed:", res.status, await res.text());
      }
    }
    return jsonResponse({ ok: true, verification_received: true, ntfy_sent });
  }

  // 2. React only to page creation / content updates
  const eventType = body.type;
  if (eventType !== "page.created" && eventType !== "page.content_updated") {
    return jsonResponse({ ok: true, ignored: eventType || "unknown" });
  }

  const pageId = body.entity?.id;
  if (!pageId) {
    return jsonResponse({ ok: true, ignored: "missing_page_id" });
  }

  // 3. Fetch title + block text (webhook payload does not include text)
  const page = await fetchNotionPageSummary(env, pageId);
  if (!page.text) {
    // SwitchBot may create an empty page before appending the transcript.
    // Ignore here and pick it up on the subsequent page.content_updated event.
    return jsonResponse({ ok: true, awaiting_content: true, page_id: pageId });
  }

  // 4. Optional: log to Workflow Queue DB if configured
  let queued = false;
  if (env.NOTION_WORKFLOW_DB_ID) {
    try {
      await createWorkflowQueueRow(env, page);
      queued = true;
    } catch (err) {
      console.error("Workflow DB insert failed:", err);
    }
  }

  // 5. Notify configured channels (ntfy.sh and/or Telegram)
  const ntfyConfigured = Boolean(env.NTFY_TOPIC);
  const telegramConfigured = Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  const preview = page.text.length > 1500 ? `${page.text.slice(0, 1500)}...` : page.text;
  const results = { ntfy_sent: false, telegram_sent: false };

  if (ntfyConfigured) {
    results.ntfy_sent = await sendNtfyNotification(env, origin, page, preview).catch((err) => {
      console.error("ntfy send failed:", err);
      return false;
    });
  }

  if (telegramConfigured) {
    const messageText = [
      `New MindClip note: ${page.title || "Untitled"}`,
      "",
      preview,
      "",
      "Tap an action below or reply directly to add context.",
    ].join("\n");

    await sendTelegramMessage(env, messageText, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Run Workflow", callback_data: `run:${pageId}` },
            { text: "Ack / Done", callback_data: `ack:${pageId}` },
          ],
          [{ text: "Snooze", callback_data: `snooze:${pageId}` }],
        ],
      },
    });
    results.telegram_sent = true;
  }

  if (!ntfyConfigured && !telegramConfigured) {
    await appendNotionComment(
      env,
      pageId,
      `[MindClip Workflow] Captured in Notion-only mode${queued ? " and added to Workflow Queue" : ""}.`
    ).catch((err) => console.error("Notion comment failed:", err));
  }

  const channels = getConfiguredChannels(env);
  return jsonResponse({
    ok: true,
    mode: channels.length ? `notion+${channels.join("+")}` : "notion-only",
    queued,
    ...results,
    page_id: pageId,
  });
}

async function handleActionCallback(request, env, pathname) {
  // Path format: /actions/<action>/<pageId>
  const parts = pathname.split("/").filter(Boolean);
  const action = parts[1];
  const pageId = parts[2];

  if (!action || !pageId) {
    return jsonResponse({ ok: false, error: "invalid_action_path" }, 400);
  }

  if (env.ACTION_SECRET) {
    const provided = request.headers.get("X-MindClip-Action-Secret") || new URL(request.url).searchParams.get("token");
    if (provided !== env.ACTION_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  const labels = {
    run: "Queued for workflow execution",
    ack: "Marked as acknowledged",
    snooze: "Snoozed for later review",
  };
  const statusNote = labels[action] || `Action received: ${action}`;

  await appendNotionComment(env, pageId, `[MindClip Workflow] ${statusNote} (via ntfy action)`).catch(
    (err) => console.error("Notion comment failed:", err)
  );

  return jsonResponse({ ok: true, action, page_id: pageId, status: statusNote });
}

async function handleTelegramWebhook(request, env) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return jsonResponse({ ok: false, error: "telegram_not_configured" }, 503);
  }

  if (env.TELEGRAM_WEBHOOK_SECRET) {
    const header = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (header !== env.TELEGRAM_WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  if (update.callback_query) {
    const cb = update.callback_query;
    const chatId = String(cb.message?.chat?.id ?? "");
    if (env.TELEGRAM_CHAT_ID && chatId !== String(env.TELEGRAM_CHAT_ID)) {
      return jsonResponse({ ok: true, ignored: "unauthorized_chat" });
    }

    const [action, pageId] = (cb.data || "").split(":");
    const labels = {
      run: "Queued for workflow execution",
      ack: "Marked as acknowledged",
      snooze: "Snoozed for later review",
    };
    const statusNote = labels[action] || `Action received: ${action}`;

    if (pageId) {
      await appendNotionComment(env, pageId, `[MindClip Workflow] ${statusNote} (via Telegram)`).catch(
        (err) => console.error("Notion comment failed:", err)
      );
    }

    await answerTelegramCallback(env, cb.id, statusNote);
    await sendTelegramMessage(env, `${statusNote}${pageId ? ` (page: ${pageId})` : ""}`);
    return jsonResponse({ ok: true, action, page_id: pageId });
  }

  if (update.message?.text) {
    const chatId = String(update.message.chat?.id ?? "");
    if (env.TELEGRAM_CHAT_ID && chatId !== String(env.TELEGRAM_CHAT_ID)) {
      return jsonResponse({ ok: true, ignored: "unauthorized_chat" });
    }

    const text = update.message.text.trim();
    await sendTelegramMessage(
      env,
      `Received: "${text.slice(0, 300)}"\nSaved in MindClip Workflow v1.2 channel.`
    );
    return jsonResponse({ ok: true, message_received: true });
  }

  return jsonResponse({ ok: true, ignored: "unhandled_update" });
}

async function sendNtfyNotification(env, origin, page, preview) {
  const server = (env.NTFY_SERVER || "https://ntfy.sh").replace(/\/$/, "");
  const tokenSuffix = env.ACTION_SECRET ? `?token=${encodeURIComponent(env.ACTION_SECRET)}` : "";
  const actions = [
    `http, Run Workflow, ${origin}/actions/run/${page.pageId}${tokenSuffix}, clear=true`,
    `http, Ack / Done, ${origin}/actions/ack/${page.pageId}${tokenSuffix}, clear=true`,
    `http, Snooze, ${origin}/actions/snooze/${page.pageId}${tokenSuffix}, clear=true`,
  ].join("; ");

  const headers = {
    Title: `MindClip: ${page.title || "Untitled"}`,
    Tags: "memo,robot",
    Actions: actions,
  };
  if (env.NTFY_TOKEN) {
    headers.Authorization = `Bearer ${env.NTFY_TOKEN}`;
  }

  const res = await fetch(`${server}/${encodeURIComponent(env.NTFY_TOPIC)}`, {
    method: "POST",
    headers,
    body: preview,
  });
  if (!res.ok) {
    console.error("ntfy send failed:", res.status, await res.text());
    return false;
  }
  return true;
}

async function fetchNotionPageSummary(env, pageId) {
  const headers = {
    Authorization: `Bearer ${env.NOTION_TOKEN}`,
    "Notion-Version": NOTION_API_VERSION,
  };

  const [pageRes, blocksRes] = await Promise.all([
    fetch(`https://api.notion.com/v1/pages/${pageId}`, { headers }),
    fetch(`https://api.notion.com/v1/blocks/${pageId}/children`, { headers }),
  ]);

  let title = "";
  if (pageRes.ok) {
    const pageData = await pageRes.json();
    const props = pageData.properties || {};
    for (const prop of Object.values(props)) {
      if (prop?.type === "title" && Array.isArray(prop.title)) {
        title = prop.title.map((t) => t.plain_text).join("").trim();
        break;
      }
    }
  }

  let text = "";
  if (blocksRes.ok) {
    const blocksData = await blocksRes.json();
    text = (blocksData.results || [])
      .map((b) => (b[b.type]?.rich_text || []).map((t) => t.plain_text).join(""))
      .filter(Boolean)
      .join("\n")
      .trim();
  }

  return { pageId, title, text };
}

async function createWorkflowQueueRow(env, page) {
  await fetch("https://api.notion.com/v1/pages", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.NOTION_TOKEN}`,
      "Notion-Version": NOTION_API_VERSION,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      parent: { database_id: env.NOTION_WORKFLOW_DB_ID },
      properties: {
        Name: {
          title: [{ text: { content: page.title || `MindClip ${page.pageId.slice(0, 8)}` } }],
        },
        Status: { select: { name: "Queued" } },
        SourcePageId: { rich_text: [{ text: { content: page.pageId } }] },
      },
    }),
  });
}

async function appendNotionComment(env, pageId, text) {
  await fetch("https://api.notion.com/v1/comments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.NOTION_TOKEN}`,
      "Notion-Version": NOTION_API_VERSION,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      parent: { page_id: pageId },
      rich_text: [{ text: { content: text } }],
    }),
  });
}

async function sendTelegramMessage(env, text, extra = {}) {
  const res = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_CHAT_ID,
        text,
        ...extra,
      }),
    }
  );
  if (!res.ok) {
    console.error("Telegram sendMessage failed:", res.status, await res.text());
  }
}

async function answerTelegramCallback(env, callbackQueryId, text) {
  await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text,
      }),
    }
  );
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
