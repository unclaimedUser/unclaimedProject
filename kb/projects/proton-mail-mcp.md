# Proton Mail MCP — project brief

Status: v0.1 ready for merge & VPS rollout (PR #39 / Issue #38).

## What it is

An MCP server (`apps/proton-mail-mcp`) that connects Chatbox to Proton Mail so **source and final sending stay in Proton Mail**, while **triage, drafting, summarization, and multi-horizon task tracking happen in Chatbox**.

Designed for low-friction, ADHD-friendly handoff: capture an email as a tracked task with a prompt and time horizon, let Chatbox produce either a `DONE` summary/answer or a `PROPOSAL` reply staged directly into Proton's `Drafts` folder, and keep track of open items until resolved.

## Architecture

```text
Proton Mail Cloud (Source & Send — E2EE)
       │
  proton-bridge --noninteractive (headless, built with make build-nogui)
       │  IMAP 127.0.0.1:1143 (STARTTLS)
       ▼
proton-mail-mcp (Node.js 22 + SQLite WAL, bound to 127.0.0.1:3000)
       │  HTTPS + Bearer token (constant-time check)
       ▼
cloudflared (Cloudflare Tunnel, e.g. mail-mcp.<domain>)
       │
       ▼
Chatbox (Processing, Proposals, Task Tracking)
```

## Key decisions

- **Drafts-only by default:** v0.1 wires IMAP only (no SMTP auto-send). Approved replies are appended to Proton's `\Drafts` mailbox so the owner reviews and hits Send in Proton Mail. Automated back-and-forth with explicit per-thread/allowlist approval gates is deferred to v0.2 once the draft loop is proven.
- **Headless Bridge via `make build-nogui`:** Official `.deb` pulls Qt/X11 desktop libraries; compiling with `make build-nogui` produces a single static binary managed by `systemd` + `pass`/GPG keystore.
- **SQLite on VPS (WAL mode):** Task state lives alongside the MCP server (`DB_PATH`), avoiding external DB latency or sync complexity in v0.1.

## Task lifecycle

`open` → `proposal_ready` → `awaiting_send` → `resolved` (or `open` → `resolved` directly for summaries/one-shot tasks).

## Safety & DNS rules

- **Never touch Proton Mail DNS records** (MX, SPF, DKIM, DMARC, verification TXT). Cloudflare Tunnel uses a dedicated subdomain CNAME only.
- **No secrets in repo:** `.env` is generated on the VPS during `deploy/bootstrap-vps.sh` with a random 256-bit `MCP_AUTH_TOKEN`.
- **Loopback isolation:** Both Bridge and MCP bind to `127.0.0.1` only.
