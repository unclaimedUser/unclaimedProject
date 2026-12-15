# Proton Mail MCP — project brief

Status: v1.0 release candidate ready (`apps/proton-mail-mcp` + VPS bootstrap + smoke test).

## What it is

An MCP server (`apps/proton-mail-mcp`) that connects Chatbox to Proton Mail so **source and final sending stay in Proton Mail**, while **triage, summarization, reply proposals, and multi-horizon task tracking happen in Chatbox**.

Designed for low-friction, ADHD-friendly handoff: capture an email as a tracked task with a prompt and time horizon, let Chatbox produce either a `done` summary/answer or a `proposal` reply staged directly into Proton's `Drafts` folder, and keep track of open items until resolved.

## Architecture

```text
Proton Mail Cloud (Source & Send — E2EE)
       │
  proton-bridge --noninteractive (headless, built with make build-nogui)
       │  IMAP 127.0.0.1:1143 (STARTTLS)
       ▼
proton-mail-mcp v1.0 (Node.js 22 + SQLite WAL, bound to 127.0.0.1:3000)
       │  HTTPS + Bearer token (constant-time check)
       ▼
cloudflared (Cloudflare Tunnel, e.g. mail-mcp.<domain>)
       │
       ▼
Chatbox (Processing, Proposals, Task Tracking)
```

## Key decisions

- **Drafts-only by default:** v1.0 wires IMAP only (no SMTP auto-send). Approved proposals are staged into Proton's `\Drafts` mailbox via `task_stage_proposal` / `mail_create_draft` with proper `In-Reply-To` and `References` threading so the owner reviews and hits Send in Proton Mail. Automated back-and-forth with explicit per-thread/allowlist approval gates is deferred to v1.1+ once the draft loop is proven.
- **Headless Bridge via `make build-nogui`:** Official `.deb` pulls Qt/X11 desktop libraries; compiling with `make build-nogui` produces a single static binary managed by `systemd` + `pass`/GPG keystore.
- **SQLite on VPS (WAL mode):** Task state lives alongside the MCP server (`DB_PATH`) with idempotent schema migrations so upgrades preserve existing tasks.

## Task lifecycle

`open` → `proposal_ready` → `awaiting_send` → `resolved` (or `open` → `resolved` directly with `outcome: "done"`).

## Safety & DNS rules

- **Never touch Proton Mail DNS records** (MX, SPF, DKIM, DMARC, verification TXT). Cloudflare Tunnel uses a dedicated subdomain CNAME only.
- **No secrets in repo:** `.env` is generated on the VPS during `deploy/bootstrap-vps.sh` with a random 256-bit `MCP_AUTH_TOKEN`.
- **Loopback isolation:** Both Bridge and MCP bind to `127.0.0.1` only.
