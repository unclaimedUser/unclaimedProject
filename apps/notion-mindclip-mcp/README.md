# notion-mindclip-mcp

Minimal, zero-dependency Cloudflare Worker MCP bridge for Chatbox AI (iOS & Desktop) to read and write sub-pages under your Notion `MindClip` parent page.

## Setup (5 minutes)

### 1. Create a Notion Internal Integration
1. Go to [notion.so/profile/integrations](https://www.notion.so/profile/integrations) → **New integration**.
2. Name it `MindClip MCP`, select your workspace, and copy the **Internal Integration Secret** (`ntn_...`).
3. Open your **`MindClip`** page in Notion → `...` (top right) → **Connections** → **Connect to** → select `MindClip MCP`.

### 2. Deploy to Cloudflare Workers (Free Tier)
```bash
cd apps/notion-mindclip-mcp
npx wrangler deploy
npx wrangler secret put NOTION_TOKEN   # paste your ntn_... token
npx wrangler secret put MCP_SECRET     # paste any random password/secret
```

### 3. Connect in Chatbox AI
- **Name:** `notion-mindclip`
- **Type:** `Remote (http/sse)`
- **Protocol:** `Auto (recommended)`
- **URL:** `https://notion-mindclip-mcp.<your-subdomain>.workers.dev`
- **HTTP Header:**
  ```text
  Authorization=Bearer <YOUR_MCP_SECRET>
  ```
