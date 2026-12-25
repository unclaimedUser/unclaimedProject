# MindClip: Low-Tech Non-Invasive Brain-to-Computer Interface (BCI)

## 1. Vision & Core Goal
Turn spoken thoughts into immediate copilot communication and executed work with **zero manual phone interaction** between speaking and having the thought available to AI.

- **User Context:** Designed to minimize executive dysfunction, decision fatigue, and freeze states (ADHD / mental health context).
- **Primary Outcomes:**
  1. **Immediate Unfreezing:** Externalize spiraling thoughts via voice and receive a calm, outside perspective + one tiny 2-minute physical step in **Chatbox AI**.
  2. **Copilot Action & Execution:** Voice dumps containing tasks, research questions, or project ideas result in copilots (Alden/Oracle, Emotional Regulation Copilot, etc.) communicating back, scheduling obligations via Work Mode, or executing work.
  3. **Passive Knowledge Base:** Automatically accumulate formatted voice notes into a searchable library without manual sorting, tagging, or folder maintenance.

---

## 2. End-to-End Architecture (v1.0 — Ready-Made Cloud Pipeline)

```text
[Physical Hardware: SwitchBot AI MindClip]
       │  (1. Hardware button press -> solo voice brain-dump)
       │  (2. Auto-sync via Bluetooth / Wi-Fi)
       ▼
[SwitchBot Cloud]
       │  (3. Native cloud-to-cloud integration — zero phone taps)
       ▼
[Notion Workspace: Flat Parent Page "MindClip"]
       │  (4. Passive storage layer; formatted sub-pages created automatically)
       ▼
[Pipedream Hosted MCP Bridge]
       │  (5. Managed OAuth -> Static private Streamable HTTP/SSE URL)
       ▼
[Chatbox AI (iOS / Desktop): Copilots + Work Mode]
       ├── Reads/searches sub-pages under "MindClip"
       ├── Reflects & unfreezes (2-sentence perspective + 1 micro-step)
       ├── Executes work or offloads tasks (Work Mode: Apple Calendar / Reminders)
       └── Synthesizes recurring patterns/ideas into summary pages on demand
```

---

## 3. Component Specifications

### A. Capture Layer (Hardware)
- **Device:** SwitchBot AI MindClip (paired physically via lanyard/keyring to a SwitchBot Safety Alarm with Apple Find My to prevent loss).
- **Configuration:**
  - **Auto-Re-Summarize:** `OFF` (conserves the 300 free monthly transcription minutes).
  - **Integration:** Native **Notion Sync** enabled and scoped strictly to the parent page `MindClip`.

### B. Storage & Knowledge Base Layer (Notion)
- **Structure:** **Strictly flat** (zero nested folders, zero complex databases, zero manual tagging).
- **Hierarchy:**
  - `MindClip` *(Top-level parent page — acts as an automated inbox/bucket)*
    - `[Auto-synced MindClip Notes]` *(Created automatically by SwitchBot)*
    - `AI Memory & Patterns` *(Optional single page updated by Chatbox AI when asked to synthesize recurring themes)*

### C. Transport / MCP Bridge Layer (Pipedream MCP)
- **Why Pipedream:** Chatbox AI on iOS requires a direct HTTP/SSE endpoint without triggering an interactive browser OAuth redirect. Pipedream handles Notion OAuth once in the browser and exposes a single static private MCP URL.
- **Security Note:** Authentication is embedded in the private Pipedream URL. Treat it like a password—never commit it to Git or share it.
- **Chatbox AI Configuration:**
  - **Name:** `notion-mindclip`
  - **Type:** `Remote (http/sse)`
  - **Protocol:** `Auto (recommended)`
  - **URL:** `<PIPEDREAM_PRIVATE_NOTION_MCP_URL>`
  - **HTTP Header:** *(Empty)*

### D. Intelligence & Action Layer (Chatbox AI)
- **Personas:** Emotional Regulation Copilot, Alden (CSO), or other connected copilots with `notion-mindclip` MCP and **Work Mode** skills enabled.
- **System Prompt Module (Append to Copilot Instructions):**

```markdown
### MindClip & Notion Knowledge Base Protocol
1. **Storage Location:** All voice notes from my SwitchBot MindClip are automatically saved as sub-pages inside my Notion parent page titled "MindClip".
2. **Unfreeze & Action Trigger:** Whenever I say I am frozen, stuck, overwhelmed, or ask to check my latest note/MindClip:
   - Immediately search Notion for the most recently created sub-page under "MindClip" and fetch its content.
   - **Sync-Latency Fallback:** If no recent note appears (cloud sync can lag), tell me calmly and offer to either check again in a moment or work from whatever I type/say right now.
   - Reflect what is actually weighing on me in **2 calm, non-judgmental sentences** so I can see the thought from the outside.
   - If the dump contains time-sensitive obligations, use Work Mode (Calendar/Reminders) or offer to park them on tomorrow's schedule so I can let go of them right now.
   - If the dump contains a clear work request for a copilot, execute it or propose the immediate next action.
   - Otherwise, propose **ONLY ONE** concrete, physical 2-minute micro-step I can take immediately (never output a multi-item to-do list).
3. **Knowledge Base Synthesis:** Only create or update pages inside "MindClip" (such as "AI Memory & Patterns") when I explicitly ask you to summarize patterns or organize ideas.
```

---

## 4. Verification & Testing Checklist
- [ ] **Notion Scope:** Confirm the parent page `MindClip` exists and is shared with the Pipedream Notion OAuth connection.
- [ ] **Chatbox MCP Handshake:** Confirm `notion-mindclip` shows a green connected status in Chatbox AI settings and is toggled ON inside the target Copilot(s).
- [ ] **Dry-Run Test (Pre-Hardware):** Create a dummy sub-page inside `MindClip` titled `Test Freeze Dump` with sample text, open Chatbox AI, and send: *"I'm feeling frozen, check my latest MindClip note."* Verify the Copilot retrieves it and follows the 2-sentence reflection + 1 micro-step rule.
- [ ] **End-to-End Hardware Test:** Record a 15-second voice note on the SwitchBot MindClip, wait for background sync to Notion, and trigger the Copilot in Chatbox without touching Notion.

---

## 5. Future Migration Path (v2.0 — Optional Remote VPS Upgrade)
*Do not implement unless v1.0 hits rate limits or custom Python automation is desired.*
- **Trigger for Upgrade:** Need for custom webhook processing, direct Git/Obsidian `.md` archiving, or eliminating third-party MCP relays.
- **v2.0 Architecture:**
  - Replace Notion/Pipedream with a Python `FastMCP` server on a Linux VPS (`Streamable HTTP`).
  - Ingest directly from **SwitchBot OpenAPI Webhooks** (`eventType: "changeReport"`, `deviceType: "AI MindClip"`, `transcription.status == 2`) using the Developer Options token from the SwitchBot app.
  - Store transcripts in SQLite (WAL mode) + commit formatted Markdown files to this Git repository for shared access across Chatbox AI and coding agents.
