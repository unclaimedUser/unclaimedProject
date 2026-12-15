# Test coverage

Run with `npm test` from `apps/proton-mail-mcp/` (or `npm test` at repo root).

## What the tests cover

| Suite | File | What is verified |
|---|---|---|
| Auth | `src/tests/auth.test.ts` | Constant-time `isAuthorized()` Bearer token comparison (exact match, missing header, wrong scheme, same-length mismatch, length mismatch) |
| Config & headers | `src/tests/config.test.ts` | Required env var enforcement, port range validation, defaults (`1143`, `3000`, `./tasks.db`), `sanitizeHeader()` CR/LF injection stripping, `extractEmailAddress()`, `buildReferences()` deduplication, and `ensureReplySubject()` |
| Task DB & lifecycle | `src/tests/tasks.test.ts` | In-memory SQLite schema creation, `message_id`/`outcome`/`horizon` persistence, active vs. resolved filtering, all valid forward transitions (`open → proposal_ready → awaiting_send → resolved`, `open → resolved`), rejection of invalid/backward transitions, and idempotent no-op updates |

Live IMAP (`listInbox`, `getThread`, `createDraft`) and `proton-bridge` integration are verified post-deploy via `deploy/smoke-test.sh` (`/health`, `401` auth check, `/ready` Bridge ping, and `/mcp` `tools/list`).
