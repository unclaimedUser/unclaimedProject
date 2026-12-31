# Agent Autonomy & Hands-Off Setup Guide

Minimal checklist to give agents full operational reach across **Cloudflare**, **Notion**, and **GitHub** while keeping Proton Mail DNS untouched and destructive changes approval-gated.

## 1. GitHub Actions Auto-Deploy (Already Wired)
Merges to `main` touching `apps/mindclip-workflows/**` auto-deploy via `.github/workflows/deploy-mindclip-workflows.yml`.

Required **GitHub repo secrets** (Settings -> Secrets and variables -> Actions):
- `CLOUDFLARE_API_TOKEN` — scoped API token for canonical account `fef5285a680c986270fc17852f6d959d`
- `CLOUDFLARE_ACCOUNT_ID` — `fef5285a680c986270fc17852f6d959d`

## 2. Cloudflare Scoped API Token (for MCP + Actions)
Create **one** scoped token in Cloudflare Dashboard -> **My Profile -> API Tokens -> Create Custom Token**:
- **Account -> Workers Scripts:** Edit
- **Account -> Workers Routes:** Edit *(if using Custom Domains)*
- **Account -> Workers Tail / Logs:** Read
- **Zone -> DNS:** Edit *(optional — never touch Proton Mail MX/TXT/CNAME records)*

Scope strictly to `Github@sec.bastuck.email's Account` (`fef5285a680c986270fc17852f6d959d`).

## 3. Worker Secrets (`mindclip-workflows`)
Set once via `wrangler secret put <NAME>` or Cloudflare Dashboard -> **Workers & Pages -> mindclip-workflows -> Settings -> Variables and Secrets**:
- `NOTION_TOKEN` — same integration token used by `notion-mindclip-mcp`
- `TELEGRAM_BOT_TOKEN` — from `@BotFather`
- `TELEGRAM_CHAT_ID` — your personal Telegram chat ID
- Optional: `TELEGRAM_WEBHOOK_SECRET`, `NOTION_WORKFLOW_DB_ID`

## 4. Deeper Notion Access
- Reusable helpers added in `apps/notion-mindclip-mcp/src/notion-tools.js` (`notionSearch`, `notionQueryDb`, `notionCreateDbRow`, `notionUpdateDbRow`, `notionAddComment`, `notionGetComments`, `notionAppendBlocks`).
- Optionally connect the official **Notion MCP Server** in Chatbox using the same integration token for zero-maintenance generic search/database/comment/block access.

## 5. Chatbox MCP Checklist
After merging, reconnect/refresh MCP servers in Chatbox so updated tools appear:
- `github` (existing)
- `notion-mindclip` (existing)
- `cloudflare` (add with scoped token above)
- Optional: official `notion` MCP
