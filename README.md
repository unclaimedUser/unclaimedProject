# unclaimedProject

Minimalist personal platform monorepo: static photography portfolio (`unclaimedlight-web`), headless Proton Mail MCP integration (`proton-mail-mcp`), and repo-native knowledge base (`kb/` + `docs/`).

## Architecture at a glance

| Component | Path | Purpose | Status |
|---|---|---|---|
| **unclaimedLight** | `apps/unclaimedlight-web/` | Zero-JS-required static photography site on Cloudflare Workers Static Assets | Live on `workers.dev` (v0.2) |
| **Proton Mail MCP** | `apps/proton-mail-mcp/` | Headless Proton Bridge IMAP + SQLite task tracker + Streamable HTTP MCP server | v1.0 code & bootstrap ready |
| **Knowledge Base** | `kb/` | Durable architecture decisions (`decisions/`), conventions, and project briefs | Checked by `npm run check:kb` |
| **Runbooks & Specs** | `docs/` | Operational runbooks, agent pipeline docs, and release candidate checklists | See [docs/index.md](docs/index.md) |
| **Tools** | `tools/` | Repo-wide validators (`check-kb.mjs`) and unit tests | Checked by `npm test` |

## Verification

```sh
npm test       # runs tools tests, unclaimedlight-web build+tests, and proton-mail-mcp build+tests
npm run check:kb
```

See [docs/tools.md](docs/tools.md) for details on developer tooling, [docs/agent-pipeline.md](docs/agent-pipeline.md) for the GitHub Actions agent workflow, and [docs/specs/v1.0.0-rc.1.md](docs/specs/v1.0.0-rc.1.md) for the v1.0 release checklist.

## License

The MIT license ([LICENSE](LICENSE)) covers code only. All photographs are all rights reserved — see [apps/unclaimedlight-web/content/LICENSE](apps/unclaimedlight-web/content/LICENSE).
