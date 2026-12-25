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
      "Create a new sub-page under the MindClip parent page (e.g., for AI Memory & Patterns synthesis).",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Page title" },
        content: { type: "string", description: "Plain text body content" },
      },
      required: ["title", "content"],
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

async function handleToolCall(name, args, env) {
  const token = env.NOTION_TOKEN;
  if (!token) throw new Error("NOTION_TOKEN secret is not configured.");

  if (name === "get_latest_mindclip_note") {
    const parentId = await findParentPageId(env);
    const children = await notionFetch(`/blocks/${parentId}/children?page_size=50`, token);
    const childPages = (children.results || []).filter((b) => b.type === "child_page");
    if (childPages.length === 0) {
      return "No sub-pages found under MindClip yet.";
    }
    childPages.sort((a, b) => new Date(b.created_time) - new Date(a.created_time));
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
    const paragraphs = (args.content || "")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .slice(0, 50)
      .map((line) => ({
        object: "block",
        type: "paragraph",
        paragraph: { rich_text: [{ type: "text", text: { content: line.slice(0, 2000) } }] },
      }));

    const created = await notionFetch("/pages", token, {
      method: "POST",
      body: JSON.stringify({
        parent: { page_id: parentId },
        properties: {
          title: { title: [{ type: "text", text: { content: args.title } }] },
        },
        children: paragraphs,
      }),
    });
    return JSON.stringify({ id: created.id, url: created.url, status: "created" }, null, 2);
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
      return new Response("notion-mindclip-mcp is running", { status: 200 });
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
        serverInfo: { name: "notion-mindclip-mcp", version: "1.0.0" },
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
