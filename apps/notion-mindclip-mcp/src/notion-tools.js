/**
 * Deeper Notion API helper module for MindClip workflows & agents.
 * Pure fetch-based (Cloudflare Workers compatible, zero extra deps).
 *
 * Provides:
 *   - notionSearch(env, query, filterType)
 *   - notionQueryDb(env, databaseId, filter, sorts, pageSize)
 *   - notionCreateDbRow(env, databaseId, properties)
 *   - notionUpdateDbRow(env, pageId, properties)
 *   - notionAddComment(env, pageId, text)
 *   - notionGetComments(env, pageId)
 *   - notionAppendBlocks(env, pageId, lines)
 *
 * All calls use env.NOTION_TOKEN and Notion-Version 2025-09-03.
 */

const NOTION_API_VERSION = "2025-09-03";

function notionHeaders(env) {
  return {
    Authorization: `Bearer ${env.NOTION_TOKEN}`,
    "Notion-Version": NOTION_API_VERSION,
    "Content-Type": "application/json",
  };
}

export async function notionSearch(env, query = "", filterType) {
  const body = {};
  if (query) body.query = query;
  if (filterType === "page" || filterType === "database") {
    body.filter = { property: "object", value: filterType };
  }
  const res = await fetch("https://api.notion.com/v1/search", {
    method: "POST",
    headers: notionHeaders(env),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`notionSearch failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function notionQueryDb(env, databaseId, { filter, sorts, pageSize = 25 } = {}) {
  const body = { page_size: pageSize };
  if (filter) body.filter = filter;
  if (sorts) body.sorts = sorts;
  const res = await fetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
    method: "POST",
    headers: notionHeaders(env),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`notionQueryDb failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function notionCreateDbRow(env, databaseId, properties) {
  const res = await fetch("https://api.notion.com/v1/pages", {
    method: "POST",
    headers: notionHeaders(env),
    body: JSON.stringify({
      parent: { database_id: databaseId },
      properties,
    }),
  });
  if (!res.ok) throw new Error(`notionCreateDbRow failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function notionUpdateDbRow(env, pageId, properties) {
  const res = await fetch(`https://api.notion.com/v1/pages/${pageId}`, {
    method: "PATCH",
    headers: notionHeaders(env),
    body: JSON.stringify({ properties }),
  });
  if (!res.ok) throw new Error(`notionUpdateDbRow failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function notionAddComment(env, pageId, text) {
  const res = await fetch("https://api.notion.com/v1/comments", {
    method: "POST",
    headers: notionHeaders(env),
    body: JSON.stringify({
      parent: { page_id: pageId },
      rich_text: [{ text: { content: text } }],
    }),
  });
  if (!res.ok) throw new Error(`notionAddComment failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function notionGetComments(env, pageId) {
  const url = `https://api.notion.com/v1/comments?block_id=${encodeURIComponent(pageId)}`;
  const res = await fetch(url, {
    method: "GET",
    headers: notionHeaders(env),
  });
  if (!res.ok) throw new Error(`notionGetComments failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function notionAppendBlocks(env, pageId, lines) {
  const children = lines.map((line) => ({
    object: "block",
    type: "paragraph",
    paragraph: {
      rich_text: [{ type: "text", text: { content: String(line).slice(0, 2000) } }],
    },
  }));
  const res = await fetch(`https://api.notion.com/v1/blocks/${pageId}/children`, {
    method: "PATCH",
    headers: notionHeaders(env),
    body: JSON.stringify({ children }),
  });
  if (!res.ok) throw new Error(`notionAppendBlocks failed (${res.status}): ${await res.text()}`);
  return res.json();
}
