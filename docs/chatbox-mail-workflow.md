# Chatbox ↔ Proton Mail Daily Workflow

How to operate the **Proton Mail MCP** from Chatbox once the VPS and Cloudflare Tunnel are live.

## Operating principles

- **Source and Send stay in Proton Mail.** Nothing is auto-sent in v1.0; proposals are staged into your Proton `Drafts` folder.
- **Process and Track in Chatbox.** Hand off incoming emails as tasks with a prompt and optional time horizon (`today`, `this-week`, `2026-12-20`), get back either a `DONE` summary/answer or a `PROPOSAL` reply, and keep track of open items until resolved.

## Core workflows

### 1. Triage unread mail
Ask Chatbox:
> "Check my unread Proton Mail inbox (`mail_list_inbox`) and summarize what needs attention today."

### 2. Single-task handoff → `DONE` (no reply needed)
Ask Chatbox:
> "Read email UID `<uid>` (`mail_get_message`), create a task (`task_handoff`), extract the key dates/actions, and mark it `resolved` with `outcome: done`."

You acknowledge the result — done, zero clutter.

### 3. Single-task handoff → `PROPOSAL` (reply draft)
Ask Chatbox:
> "Fetch the full thread for UID `<uid>` (`mail_get_thread`), open a task (`task_handoff`), and draft a concise reply proposal (`task_update` with `status: proposal_ready`)."

Once you approve or tweak the wording:
> "Sign off on task `<id>` (`task_stage_proposal`)."

`task_stage_proposal` writes the threaded reply (`Re: ...`, `In-Reply-To`, `References`) straight into your Proton `Drafts` folder and sets the task to `awaiting_send`. Open Proton Mail on iPhone, review, and hit Send.

### 4. Close out sent items
Ask Chatbox:
> "List all open mail tasks (`task_list`)."
> "Mark task `<id>` `resolved` (`task_update`) — I sent the draft."

## Ready-to-paste Chatbox MCP setup

- **Name:** `proton-mail`
- **Transport:** Streamable HTTP (`POST` / `GET`)
- **URL:** `https://mail-mcp.<your-domain>/mcp`
- **Header:** `Authorization: Bearer <MCP_AUTH_TOKEN>`
