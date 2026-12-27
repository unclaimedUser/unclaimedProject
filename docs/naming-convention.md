# Naming Convention

Shared naming rules for all human contributors and AI agents working on `unclaimedUser/unclaimedProject` and MindClip.

## 1. Git Branches
- **Chatbox-created branches:** `chatbox/<type>-<short-slug>` (e.g. `chatbox/feat-ai-memory-mcp`, `chatbox/docs-naming-and-memory`)
- **Human / other branches:** `<type>/<short-slug>` (`feat/`, `fix/`, `docs/`, `chore/`, `refactor/`)
- `main` is protected—always branch and open a PR.

## 2. Commits & Pull Requests
Use **Conventional Commits**:
- `feat(scope): ...` — new capability or tool
- `fix(scope): ...` — bug fix
- `docs(scope): ...` — documentation only
- `chore(scope): ...` — maintenance, deps, CI

## 3. Notion `AI Memory` Keys & Namespaces
- **Keys:** lowercase dot-notation `<domain>.<subdomain>.<item>`
  - Examples: `infra.vps.ip`, `user.pref.tone`, `project.mindclip.status`
- **Namespaces:**
  - `global` — cross-project preferences and identity
  - `project:<name>` — project-specific state (e.g. `project:mindclip`)
  - `infra` — servers, DNS, Cloudflare, Tailscale
- **Tags:** lowercase single words (`infra`, `decision`, `fact`, `preference`, `blocker`)

## 4. Cloudflare Workers, MCP Servers & Services
- **Lowercase kebab-case:** `notion-mindclip-mcp`, `mindclip-workflows`
- **Canonical Cloudflare account:** `unclaimedproject.workers.dev` (`fef5285a680c986270fc17852f6d959d`)
