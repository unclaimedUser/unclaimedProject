# 0002 — Drop Cloudflare D1 copy of the KB

Date: 2026-12-15 · Status: accepted

## Context

The original pre-pivot architecture planned to sync `kb/` markdown files into a Cloudflare D1
FTS5 database behind an Ops MCP server so Chatbox and background clients could search
project knowledge. Since the iPhone-only pivot (`unclaimedUser/unclaimedProject`), Chatbox
reads and edits the repository directly through the GitHub MCP server, and GitHub Actions
agents have a full local checkout.

## Decision

Drop the Cloudflare D1 KB sync. Keep `unclaimedUser/unclaimedProject` (via GitHub MCP and Git
checkouts) as the single source of truth for `kb/` and `docs/`.

## Consequences

- Zero sync lag, zero split-brain between repo files and a D1 mirror, and no extra Worker/D1
  maintenance overhead.
- `kb/index.md` remains the map; `npm run check:kb` enforces structure in CI.
- Revisit only if a non-GitHub background Worker or external teammate needs low-latency
  full-text search over `kb/` without GitHub API access.
