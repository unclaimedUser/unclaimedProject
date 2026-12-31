# mindclip-workflows (v1.0.0)

Minimal, low-friction proactive workflow trigger and two-way messaging bridge for MindClip:

`MindClip dictation` -> `Notion` -> `POST /webhooks/notion` -> `Telegram` (inline buttons / reply) -> `Notion comment / Workflow Queue`.

This worker is intentionally separate from `notion-mindclip-mcp` so messaging providers (Telegram now, Discord/Matrix/Signal later) can be swapped or stress-tested in parallel.

## Required Secrets

Never commit secret values. Set them via `wrangler secret put <NAME>` or Cloudflare Dashboard:

- `NOTION_TOKEN` — same Notion integration token used by `notion-mindclip-mcp`
- `TELEGRAM_BOT_TOKEN` — created via `@BotFather`
- `TELEGRAM_CHAT_ID` — your personal Telegram chat ID

Optional:

- `TELEGRAM_WEBHOOK_SECRET` — secret string checked against `X-Telegram-Bot-Api-Secret-Token`
- `NOTION_WORKFLOW_DB_ID` — Notion database ID for logging queued runs (properties: `Name`, `Status`, `SourcePageId`)

## Deploy & Wire Up

1. Deploy the worker from `apps/mindclip-workflows`:
   ```bash
   npx wrangler deploy
   ```
2. (Optional) Bind a custom domain in Cloudflare Dashboard:
   **Workers & Pages -> mindclip-workflows -> Settings -> Domains & Routes -> Custom Domain** (e.g. `workflows.yourdomain.com`).
3. Register the Telegram webhook:
   ```bash
   curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<YOUR_WORKER_URL>/webhooks/telegram&secret_token=<TELEGRAM_WEBHOOK_SECRET>"
   ```
4. Create a Notion webhook pointing to:
   `https://<YOUR_WORKER_URL>/webhooks/notion`
   Subscribe to `page.created` and `page.content_updated` on your MindClip parent page. Check Worker logs for `NOTION_VERIFICATION_TOKEN` to complete the handshake.
