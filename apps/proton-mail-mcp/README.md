# proton-mail-mcp

MCP server (v1.0.0) that connects Chatbox (or any MCP client) to a Proton Mail mailbox via headless Proton Mail Bridge on an always-on Linux VPS.

**Default mode is Drafts-only** — the server never auto-sends. All outbound replies are staged in Proton's `Drafts` folder for manual review and sending from Proton Mail.

---

## Architecture

```text
Chatbox / MCP client
        │  HTTPS + Bearer token
        ▼
Cloudflare Tunnel → 127.0.0.1:3000
        │
proton-mail-mcp v1.0 (Node.js 22 + SQLite WAL)
        │
  IMAP 127.0.0.1:1143 (STARTTLS)
        │
proton-bridge --noninteractive → Proton Mail Cloud (Source & Send)
```

---

## One-Command VPS Bootstrap (Ubuntu 24.04 LTS)

`deploy/bootstrap-vps.sh` automates Node 22, `cloudflared`, headless `proton-bridge` (`make build-nogui`, avoiding GUI/Qt dependencies), `pass`/GPG keystore, building the MCP server, generating a random `MCP_AUTH_TOKEN` in `.env`, and installing the `systemd` services.

```bash
curl -fsSL https://raw.githubusercontent.com/unclaimedUser/unclaimedProject/main/apps/proton-mail-mcp/deploy/bootstrap-vps.sh | sudo bash
```

Then run the one-time interactive Bridge login (required for Proton 2FA):

```bash
sudo -u proton proton-bridge --cli
# inside CLI:
login
info
exit
```

Put your Proton address (`IMAP_USER`) and Bridge-generated password (`IMAP_PASS` from `info`) into `/home/proton/app/apps/proton-mail-mcp/.env`, then start both services:

```bash
sudo systemctl start proton-bridge proton-mail-mcp
curl -s http://127.0.0.1:3000/health
```

---

## Cloudflare Tunnel & Smoke Test

Create a tunnel (using a dedicated subdomain like `mail-mcp.<your-domain>` — **never** modify Proton Mail MX/SPF/DKIM/DMARC/TXT records):

```bash
cloudflared tunnel login
cloudflared tunnel create proton-mail-mcp
cloudflared tunnel route dns proton-mail-mcp mail-mcp.example.com
```

`/etc/cloudflared/config.yml`:

```yaml
tunnel: <tunnel-id>
credentials-file: /root/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: mail-mcp.example.com
    service: http://127.0.0.1:3000
  - service: http_status:404
```

Install `cloudflared` as a service, run the v1.0 smoke test, and connect Chatbox:

```bash
sudo cloudflared service install
sudo systemctl enable --now cloudflared
bash /home/proton/app/apps/proton-mail-mcp/deploy/smoke-test.sh https://mail-mcp.example.com <MCP_AUTH_TOKEN>
```

Connect Chatbox to `https://mail-mcp.example.com/mcp` with header `Authorization: Bearer <MCP_AUTH_TOKEN>`.

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `IMAP_HOST` | ✓ | — | Bridge IMAP host (`127.0.0.1`) |
| `IMAP_PORT` | | `1143` | Bridge IMAP port |
| `IMAP_USER` | ✓ | — | Full Proton Mail address |
| `IMAP_PASS` | ✓ | — | Bridge-generated password (not login password) |
| `MCP_AUTH_TOKEN` | ✓ | — | Bearer token for MCP clients |
| `PORT` | | `3000` | Local HTTP listen port |
| `DB_PATH` | | `./tasks.db` | SQLite file path |

---

## HTTP Endpoints

| Path | Auth | Description |
|---|---|---|
| `GET /health` | None | Liveness probe (`status`, `version`) |
| `GET /ready` | Bearer | Readiness probe — verifies Bridge IMAP connection & mailbox count |
| `POST /mcp` | Bearer | Streamable HTTP MCP endpoint |
| `GET /mcp` | Bearer | SSE channel for MCP server messages |

---

## MCP Tools (v1.0)

| Tool | Description |
|---|---|
| `mail_list_mailboxes` | List available Proton IMAP folders & labels |
| `mail_list_inbox` | List recent messages in INBOX or another folder (`limit`, `unread_only`, `mailbox`) |
| `mail_search_inbox` | Search by `from`, `subject`, `text`, or `unread_only` |
| `mail_get_message` | Fetch & MIME-parse a message (`textBody`, `replyTo`, `messageId`, `references`, attachments) |
| `mail_get_thread` | Fetch the full thread across INBOX + Sent in chronological order |
| `mail_create_draft` | Append a draft to Proton's `Drafts` folder with `In-Reply-To`/`References` (never auto-sends) |
| `task_handoff` | Create a tracked task tied to an email (`email_uid`, `message_id`, `prompt`, `horizon`) |
| `task_list` | List tracked tasks (defaults to active/non-resolved unless filtered) |
| `task_update` | Advance task status, set `outcome` (`done` / `proposal`), or attach proposal/notes |
| `task_stage_proposal` | Sign off on a task proposal: saves reply to Proton `Drafts` & marks `awaiting_send` |

### Task State Machine

```text
open → proposal_ready → awaiting_send → resolved
  └──────────────────────────────────→ resolved
```

---

## Tests

```bash
npm test
```

What tests cover:
- `src/tests/config.test.ts`: required env var checks, defaults, port validation, `sanitizeHeader`, `buildReferences`, and `ensureReplySubject`.
- `src/tests/tasks.test.ts`: SQLite task creation, `message_id`/`outcome`/`horizon` storage, active vs. resolved filtering, and all valid/invalid state-machine transitions.
- `src/tests/auth.test.ts`: constant-time Bearer token comparison (`isAuthorized`).

---

## Security Notes

- **DNS records:** Proton Mail MX/SPF/DKIM/DMARC/TXT records are never touched.
- **Local-only bind:** Both Bridge (`127.0.0.1:1143`) and `proton-mail-mcp` (`127.0.0.1:3000`) bind only to loopback; external access goes solely through Cloudflare Tunnel + Bearer auth.
- **Drafts-only:** No SMTP credentials or send paths are wired in v1.0.
