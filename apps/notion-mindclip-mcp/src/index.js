/**
 * Minimal, zero-dependency Streamable HTTP MCP server for Notion MindClip.
 * Designed for Chatbox AI (iOS & Desktop) using a Notion Internal Integration Token.
 */

const NOTION_API = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";

const TOOLS = [
  {
    name: "get_latest_mindclip_note",
    description:
      "Fetch the most recently created sub-page under the MindClip parent page in Notion, including its full text content.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "list_recent_mindclip_notes",
    description: "List the most recent sub-pages under the MindClip parent page (title, id, created_time).",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max number of notes to return (default 10, max 50)" },
      },
    },
  },
  {
    name: "get_notes_since",
    description: "Fetch all MindClip sub-pages created within the last N hours, including their full text.",
    inputSchema: {
      type: "object",
      properties: {
        hours: { type: "number", description: "Lookback window in hours (default 24)" },
      },
    },
  },
  {
    name: "search_mindclip_notes",
    description: "Search Notion pages accessible to the MindClip integration by keyword.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query text" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_mindclip_page",
    description: "Fetch the full text content of a specific Notion page by its page_id.",
    inputSchema: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Notion page UUID" },
      },
      required: ["page_id"],
    },
  },
  {
    name: "create_mindclip_subpage",
    description:
      "Create a new sub-page under the MindClip parent page (e.g., for AI Memory & Patterns synthesis). Supports # / ## headings and - bullet lines.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Page title" },
        content: { type: "string", description: "Markdown-light body content" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "find_or_create_mindclip_subpage",
    description:
      "Find an existing sub-page under MindClip by exact title (case-insensitive), or create it if it does not exist.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Sub-page title" },
        content: { type: "string", description: "Initial content if created (optional)" },
      },
      required: ["title"],
    },
  },
  {
    name: "append_to_mindclip_page",
    description:
      "Append new blocks (paragraphs, # / ## headings, - bullets) to an existing Notion page.",
    inputSchema: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Notion page UUID" },
        content: { type: "string", description: "Markdown-light content to append" },
      },
      required: ["page_id", "content"],
    },
  },
  {
    name: "update_mindclip_page_title",
    description: "Rename an existing Notion page.",
    inputSchema: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Notion page UUID" },
        title: { type: "string", description: "New page title" },
      },
      required: ["page_id", "title"],
    },
  },
  {
    name: "archive_mindclip_page",
    description: "Archive (soft-delete) a Notion page.",
    inputSchema: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Notion page UUID" },
      },
      required: ["page_id"],
    },
  },
];

async function notionFetch(path, token, options = {}) {
  const res = await fetch(`${NOTION_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Notion API ${res.status}: ${errText}`);
  }
  return res.json();
}

function extractTitle(page) {
  const props = page.properties || {};
  for (const key of Object.keys(props)) {
    if (props[key]?.type === "title") {
      return (props[key].title || []).map((t) => t.plain_text).join("") || "Untitled";
    }
  }
  return "Untitled";
}

function extractBlockText(block) {
  if (block.type === "child_page") {
    return `[Sub-page: ${block.child_page?.title || "Untitled"}] (id: ${block.id})`;
  }
  const type = block.type;
  const data = block[type];
  if (!data || !Array.isArray(data.rich_text)) return "";
  return data.rich_text.map((t) => t.plain_text).join("");
}

function textToBlocks(content) {
  return (content || "")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .slice(0, 80)
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("## ")) {
        return {
          object: "block",
          type: "heading_2",
          heading_2: { rich_text: [{ type: "text", text: { content: trimmed.slice(3, 2000) } }] },
        };
      }
      if (trimmed.startsWith("# ")) {
        return {
          object: "block",
          type: "heading_1",
          heading_1: { rich_text: [{ type: "text", text: { content: trimmed.slice(2, 2000) } }] },
        };
      }
      if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        return {
          object: "block",
          type: "bulleted_list_item",
          bulleted_list_item: {
            rich_text: [{ type: "text", text: { content: trimmed.slice(2, 2000) } }],
          },
        };
      }
      return {
        object: "block",
        type: "paragraph",
        paragraph: { rich_text: [{ type: "text", text: { content: line.slice(0, 2000) } }] },
      };
    });
}

async function getPageText(pageId, token) {
  const data = await notionFetch(`/blocks/${pageId}/children?page_size=100`, token);
  return (data.results || [])
    .map(extractBlockText)
    .filter(Boolean)
    .join("\n");
}

async function findParentPageId(env) {
  if (env.MINDCLIP_PAGE_ID) return env.MINDCLIP_PAGE_ID;
  const title = (env.MINDCLIP_PARENT_TITLE || "MindClip").toLowerCase();
  const search = await notionFetch("/search", env.NOTION_TOKEN, {
    method: "POST",
    body: JSON.stringify({
      query: title,
      filter: { value: "page", property: "object" },
      page_size: 20,
    }),
  });
  const results = search.results || [];
  const exact = results.find((p) => extractTitle(p).toLowerCase() === title);
  if (exact) return exact.id;
  const partial = results.find((p) => extractTitle(p).toLowerCase().includes(title));
  if (partial) return partial.id;
  throw new Error(`Parent page matching "${title}" not found. Share it with your Notion integration.`);
}

async function getSortedChildPages(env) {
  const parentId = await findParentPageId(env);
  const children = await notionFetch(`/blocks/${parentId}/children?page_size=100`, env.NOTION_TOKEN);
  const childPages = (children.results || []).filter((b) => b.type === "child_page");
  childPages.sort((a, b) => new Date(b.created_time) - new Date(a.created_time));
  return { parentId, childPages };
}

async function handleToolCall(name, args, env) {
  const token = env.NOTION_TOKEN;
  if (!token) throw new Error("NOTION_TOKEN secret is not configured.");

  if (name === "get_latest_mindclip_note") {
    const { childPages } = await getSortedChildPages(env);
    if (childPages.length === 0) return "No sub-pages found under MindClip yet.";
    const latest = childPages[0];
    const text = await getPageText(latest.id, token);
    return JSON.stringify(
      {
        id: latest.id,
        title: latest.child_page?.title || "Untitled",
        created_time: latest.created_time,
        content: text || "(Empty page)",
      },
      null,
      2
    );
  }

  if (name === "list_recent_mindclip_notes") {
    const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50);
    const { childPages } = await getSortedChildPages(env);
    return JSON.stringify(
      childPages.slice(0, limit).map((p) => ({
        id: p.id,
        title: p.child_page?.title || "Untitled",
        created_time: p.created_time,
      })),
      null,
      2
    );
  }

  if (name === "get_notes_since") {
    const hours = Number(args.hours) || 24;
    const cutoff = Date.now() - hours * 3600 * 1000;
    const { childPages } = await getSortedChildPages(env);
    const recent = childPages.filter((p) => new Date(p.created_time).getTime() >= cutoff);
    const notes = await Promise.all(
      recent.map(async (p) => ({
        id: p.id,
        title: p.child_page?.title || "Untitled",
        created_time: p.created_time,
        content: (await getPageText(p.id, token)) || "(Empty page)",
      }))
    );
    return JSON.stringify(notes, null, 2);
  }

  if (name === "search_mindclip_notes") {
    const search = await notionFetch("/search", token, {
      method: "POST",
      body: JSON.stringify({
        query: args.query,
        filter: { value: "page", property: "object" },
        sort: { direction: "descending", timestamp: "last_edited_time" },
        page_size: 10,
      }),
    });
    const results = (search.results || []).map((p) => ({
      id: p.id,
      title: extractTitle(p),
      created_time: p.created_time,
      last_edited_time: p.last_edited_time,
    }));
    return JSON.stringify(results, null, 2);
  }

  if (name === "get_mindclip_page") {
    const page = await notionFetch(`/pages/${args.page_id}`, token);
    const text = await getPageText(args.page_id, token);
    return JSON.stringify(
      {
        id: page.id,
        title: extractTitle(page),
        created_time: page.created_time,
        content: text || "(Empty page)",
      },
      null,
      2
    );
  }

  if (name === "create_mindclip_subpage") {
    const parentId = await findParentPageId(env);
    const created = await notionFetch("/pages", token, {
      method: "POST",
      body: JSON.stringify({
        parent: { page_id: parentId },
        properties: {
          title: { title: [{ type: "text", text: { content: args.title } }] },
        },
        children: textToBlocks(args.content),
      }),
    });
    return JSON.stringify({ id: created.id, url: created.url, status: "created" }, null, 2);
  }

  if (name === "find_or_create_mindclip_subpage") {
    const { parentId, childPages } = await getSortedChildPages(env);
    const existing = childPages.find(
      (p) => (p.child_page?.title || "").toLowerCase() === args.title.toLowerCase()
    );
    if (existing) {
      return JSON.stringify({
        id: existing.id,
        title: existing.child_page?.title,
        status: "found",
      });
    }
    const created = await notionFetch("/pages", token, {
      method: "POST",
      body: JSON.stringify({
        parent: { page_id: parentId },
        properties: {
          title: { title: [{ type: "text", text: { content: args.title } }] },
        },
        children: textToBlocks(args.content || ""),
      }),
    });
    return JSON.stringify({ id: created.id, url: created.url, status: "created" }, null, 2);
  }

  if (name === "append_to_mindclip_page") {
    const blocks = textToBlocks(args.content);
    if (blocks.length === 0) return "Nothing to append.";
    await notionFetch(`/blocks/${args.page_id}/children`, token, {
      method: "PATCH",
      body: JSON.stringify({ children: blocks }),
    });
    return JSON.stringify({ page_id: args.page_id, appended_blocks: blocks.length, status: "appended" });
  }

  if (name === "update_mindclip_page_title") {
    await notionFetch(`/pages/${args.page_id}`, token, {
      method: "PATCH",
      body: JSON.stringify({
        properties: {
          title: { title: [{ type: "text", text: { content: args.title } }] },
        },
      }),
    });
    return JSON.stringify({ page_id: args.page_id, title: args.title, status: "updated" });
  }

  if (name === "archive_mindclip_page") {
    await notionFetch(`/pages/${args.page_id}`, token, {
      method: "PATCH",
      body: JSON.stringify({ archived: true }),
    });
    return JSON.stringify({ page_id: args.page_id, status: "archived" });
  }

  throw new Error(`Unknown tool: ${name}`);
}

function jsonRpcResult(id, result) {
  return Response.json({ jsonrpc: "2.0", id, result });
}

function jsonRpcError(id, code, message) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status: 400 });
}

export default {
  async fetch(request, env) {
    if (request.method === "GET") {
      return new Response("notion-mindclip-mcp v1.1.1 is running", { status: 200 });
    }
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    if (env.MCP_SECRET) {
      const auth = request.headers.get("Authorization") || "";
      if (auth !== `Bearer ${env.MCP_SECRET}`) {
        return new Response("Unauthorized", { status: 401 });
      }
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonRpcError(null, -32700, "Parse error");
    }

    const { id, method, params } = body;

    if (method === "initialize") {
      return jsonRpcResult(id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "notion-mindclip-mcp", version: "1.1.1" },
      });
    }

    if (method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }

    if (method === "tools/list") {
      return jsonRpcResult(id, { tools: TOOLS });
    }

    if (method === "tools/call") {
      try {
        const text = await handleToolCall(params?.name, params?.arguments || {}, env);
        return jsonRpcResult(id, {
          content: [{ type: "text", text }],
        });
      } catch (err) {
        return jsonRpcResult(id, {
          content: [{ type: "text", text: `Error: ${err.message}` }],
          isError: true,
        });
      }
    }

    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  },
};
