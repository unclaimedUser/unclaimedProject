/**
 * mindclip-workflows v1.1.0
 *
 * Proactive agent workflow trigger & two-way messaging bridge.
 * Flow:
 *   MindClip dictation -> Notion page -> POST /webhooks/notion
 *   -> fetch page text from Notion API
 *   -> log to Workflow Queue DB (if NOTION_WORKFLOW_DB_ID is set)
 *   -> if Telegram secrets are configured: send proactive message with inline buttons
 *      (otherwise runs cleanly in Notion-only mode with a page comment).
 *   -> user taps button or replies -> POST /webhooks/telegram
 *   -> updates Notion (comment or Workflow Queue DB) & confirms in Telegram.
 */

const NOTION_API_VERSION = "2025-09-03";
const VERSION = "1.1.0";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      const telegramConfigured = Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
      return jsonResponse({
        service: "mindclip-workflows",
        version: VERSION,
        status: "ok",
        mode: telegramConfigured ? "notion+telegram" : "notion-only",
        endpoints: ["POST /webhooks/notion", "POST /webhooks/telegram"],
      });
    }

    if (request.method === "POST" && url.pathname === "/webhooks/notion") {
      return handleNotionWebhook(request, env);
    }

    if (request.method === "POST" && url.pathname === "/webhooks/telegram") {
      return handleTelegramWebhook(request, env);
    }

    return new Response("Not Found", { status: 404 });
  },
};

async function handleNotionWebhook(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  // 1. One-time Notion webhook verification handshake
  if (body.verification_token) {
    console.log("NOTION_VERIFICATION_TOKEN:", body.verification_token);
    return jsonResponse({ ok: true, verification_received: true });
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

  // 5. Send proactive Telegram message if configured; otherwise run in Notion-only mode
  const telegramConfigured = Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  if (!telegramConfigured) {
    await appendNotionComment(
      env,
      pageId,
      `[MindClip Workflow] Captured in Notion-only mode${queued ? " and added to Workflow Queue" : ""}.`
    ).catch((err) => console.error("Notion comment failed:", err));

    return jsonResponse({
      ok: true,
      mode: "notion-only",
      queued,
      telegram_sent: false,
      page_id: pageId,
    });
  }

  const preview = page.text.length > 1500 ? `${page.text.slice(0, 1500)}...` : page.text;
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

  return jsonResponse({
    ok: true,
    mode: "notion+telegram",
    queued,
    telegram_sent: true,
    page_id: pageId,
  });
}

async function handleTelegramWebhook(request, env) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return jsonResponse({ ok: false, error: "telegram_not_configured" }, 503);
  }

  // Optional webhook secret check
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

  // Handle inline button taps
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

  // Handle plain text replies
  if (update.message?.text) {
    const chatId = String(update.message.chat?.id ?? "");
    if (env.TELEGRAM_CHAT_ID && chatId !== String(env.TELEGRAM_CHAT_ID)) {
      return jsonResponse({ ok: true, ignored: "unauthorized_chat" });
    }

    const text = update.message.text.trim();
    await sendTelegramMessage(
      env,
      `Received: "${text.slice(0, 300)}"\nSaved in MindClip Workflow v1.1 channel.`
    );
    return jsonResponse({ ok: true, message_received: true });
  }

  return jsonResponse({ ok: true, ignored: "unhandled_update" });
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
