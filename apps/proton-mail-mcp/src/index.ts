/**
 * HTTP + Streamable MCP entrypoint for proton-mail-mcp.
 *
 * Exposes 10 MCP tools (`mail_*` and `task_*`) over Express + StreamableHTTPServerTransport
 * bound strictly to `127.0.0.1` behind Cloudflare Tunnel (`cloudflared`) and Bearer auth.
 */

import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { ensureReplySubject, extractEmailAddress, ImapClient } from './imap.js';
import { TaskDB, type TaskOutcome, type TaskStatus } from './db.js';
import { isAuthorized } from './auth.js';

const config = loadConfig();
const imap = new ImapClient(config.imap);
const db = new TaskDB(config.dbPath);

/**
 * Build a fresh stateless McpServer instance per HTTP request.
 * The shared `imap` and `db` singletons are captured via closure so there is no
 * session-stickiness requirement across Cloudflare Tunnel reconnects.
 */
function buildServer(): McpServer {
  const server = new McpServer({ name: 'proton-mail', version: '1.0.0' });

  server.tool(
    'mail_list_mailboxes',
    'List available Proton Mail IMAP folders and labels',
    {},
    async () => {
      try {
        const boxes = await imap.listMailboxes();
        return toJson(boxes);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'mail_list_inbox',
    'List recent messages in a Proton Mail folder (defaults to INBOX)',
    {
      limit: z.number().int().min(1).max(100).default(20).describe('Max messages to return'),
      unread_only: z.boolean().default(false).describe('Return only unread messages'),
      mailbox: z.string().default('INBOX').describe('IMAP folder path (default INBOX)'),
    },
    async ({ limit, unread_only, mailbox }) => {
      try {
        const messages = await imap.listInbox(limit, unread_only, mailbox);
        return toJson(messages);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'mail_search_inbox',
    'Search messages in a mailbox (default INBOX) by sender, subject, text, or unread status',
    {
      from: z.string().optional().describe('Sender substring or address'),
      subject: z.string().optional().describe('Subject substring'),
      text: z.string().optional().describe('Header or body text search'),
      unread_only: z.boolean().default(false).describe('Match only unread messages'),
      limit: z.number().int().min(1).max(50).default(20).describe('Max messages to return'),
      mailbox: z.string().default('INBOX').describe('IMAP folder path (default INBOX)'),
    },
    async ({ from, subject, text, unread_only, limit, mailbox }) => {
      try {
        const messages = await imap.searchInbox({
          from,
          subject,
          text,
          unreadOnly: unread_only,
          limit,
          mailbox,
        });
        return toJson(messages);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'mail_get_message',
    'Fetch and parse a message by IMAP UID (returns decoded body, Reply-To, Message-ID, References)',
    {
      uid: z.string().describe('IMAP UID of the message'),
      mailbox: z.string().default('INBOX').describe('IMAP folder path (default INBOX)'),
    },
    async ({ uid, mailbox }) => {
      try {
        const msg = await imap.getMessage(uid, mailbox);
        if (!msg) return toError(new Error(`Message UID ${uid} in ${mailbox} not found`));
        return toJson(msg);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'mail_get_thread',
    'Fetch the full email thread (INBOX + Sent) for an IMAP UID in chronological order',
    {
      uid: z.string().describe('IMAP UID of any message in the thread'),
      mailbox: z.string().default('INBOX').describe('IMAP folder path of the seed UID'),
    },
    async ({ uid, mailbox }) => {
      try {
        const messages = await imap.getThread(uid, mailbox);
        if (messages.length === 0) {
          return toError(new Error(`Message UID ${uid} in ${mailbox} not found`));
        }
        return toJson(messages);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'mail_create_draft',
    'Append a reply or new draft to the Proton Drafts folder — never auto-sends',
    {
      to: z.string().email().describe('Recipient email address'),
      subject: z.string().min(1).describe('Message subject'),
      body: z.string().describe('Plain-text message body'),
      in_reply_to: z
        .string()
        .optional()
        .describe('Message-ID of the email being replied to (e.g. <abc@protonmail.com>)'),
      references: z
        .array(z.string())
        .optional()
        .describe('Optional References header chain from the source email'),
    },
    async ({ to, subject, body, in_reply_to, references }) => {
      try {
        const res = await imap.createDraft({
          to,
          subject,
          body,
          inReplyTo: in_reply_to,
          references,
        });
        return {
          content: [{ type: 'text', text: `Draft saved to ${res.draftsMailbox} folder.` }],
        };
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'task_handoff',
    'Create a tracked task tied to an email with a prompt and optional time horizon',
    {
      email_uid: z.string().describe('IMAP UID of the source email'),
      message_id: z.string().optional().describe('RFC 2822 Message-ID of the source email'),
      subject: z.string().describe('Task subject'),
      sender: z.string().describe('Email address (or display name + address) of the sender'),
      prompt: z.string().describe('Instruction for handling this email task'),
      horizon: z
        .string()
        .optional()
        .describe('Deadline or time horizon (e.g. today, 2026-12-20, this-week)'),
    },
    async ({ email_uid, message_id, subject, sender, prompt, horizon }) => {
      try {
        const task = db.createTask({ email_uid, message_id, subject, sender, prompt, horizon });
        return toJson(task);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'task_list',
    'List tracked tasks (defaults to active/non-resolved unless status or include_resolved is set)',
    {
      status: z
        .enum(['open', 'proposal_ready', 'awaiting_send', 'resolved'])
        .optional()
        .describe('Filter by exact task status'),
      include_resolved: z
        .boolean()
        .default(false)
        .describe('When status is omitted, include resolved tasks too (default false)'),
    },
    async ({ status, include_resolved }) => {
      try {
        const tasks = db.listTasks(status as TaskStatus | undefined, include_resolved);
        return toJson(tasks);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'task_update',
    'Update a task: advance status, set outcome (done/proposal), or attach proposal/notes',
    {
      id: z.number().int().positive().describe('Task ID'),
      status: z
        .enum(['open', 'proposal_ready', 'awaiting_send', 'resolved'])
        .optional()
        .describe('New status (must follow allowed state-machine transitions)'),
      outcome: z
        .enum(['pending', 'done', 'proposal'])
        .optional()
        .describe('Task resolution shape: done (no reply needed) or proposal (reply draft)'),
      proposal_text: z.string().optional().describe('Draft reply text to propose for review'),
      notes: z.string().optional().describe('Summary, findings, or follow-up notes'),
    },
    async ({ id, status, outcome, proposal_text, notes }) => {
      try {
        const task = db.updateTask(id, {
          status: status as TaskStatus | undefined,
          outcome: outcome as TaskOutcome | undefined,
          proposal_text,
          notes,
        });
        return toJson(task);
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'task_stage_proposal',
    'Sign off on a task proposal: saves the reply to Proton Drafts and marks task awaiting_send',
    {
      id: z.number().int().positive().describe('Task ID'),
      to: z.string().email().optional().describe('Override recipient (defaults to task.sender)'),
      subject: z.string().optional().describe('Override subject (defaults to Re: <task.subject>)'),
      body: z.string().optional().describe('Override reply body (defaults to task.proposal_text)'),
      in_reply_to: z.string().optional().describe('Override Message-ID (defaults to task.message_id)'),
      references: z.array(z.string()).optional().describe('Optional References header chain'),
    },
    async ({ id, to, subject, body, in_reply_to, references }) => {
      try {
        const existing = db.getTask(id);
        if (!existing) return toError(new Error(`Task ${id} not found`));

        const draftBody = body ?? existing.proposal_text;
        if (!draftBody) {
          return toError(new Error(`Task ${id} has no proposal_text and no body was provided`));
        }

        // Normalize `task.sender` so values stored as `"Name <addr@dom>"` produce a valid `To:` header.
        const recipient = to ?? extractEmailAddress(existing.sender);
        const draftSubject = subject ? subject : ensureReplySubject(existing.subject);
        const replyToId = in_reply_to ?? existing.message_id ?? undefined;

        const res = await imap.createDraft({
          to: recipient,
          subject: draftSubject,
          body: draftBody,
          inReplyTo: replyToId,
          references,
        });

        // Advance through `proposal_ready` first if the task was still `open`,
        // respecting the strict state machine without requiring two manual calls.
        if (existing.status === 'open') {
          db.updateTask(id, {
            status: 'proposal_ready',
            outcome: 'proposal',
            proposal_text: draftBody,
          });
        }
        const updated = db.updateTask(id, {
          status: 'awaiting_send',
          outcome: 'proposal',
          proposal_text: draftBody,
        });

        return toJson({
          staged_to: res.draftsMailbox,
          task: updated,
          next_step: 'Review and hit Send in Proton Mail, then mark task resolved.',
        });
      } catch (err) {
        return toError(err);
      }
    }
  );

  return server;
}

function toJson(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function toError(err: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: `Error: ${err instanceof Error ? err.message : String(err)}`,
      },
    ],
    isError: true,
  };
}

const app = express();
// Cap JSON payload size for MCP tool calls; prevents memory pressure on a small CX22 VPS.
app.use(express.json({ limit: '1mb' }));

// Unauthenticated liveness probe (exposes no mail, config, or secrets).
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'proton-mail-mcp', version: '1.0.0' });
});

function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!isAuthorized(req.headers.authorization, config.mcpAuthToken)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

app.use('/mcp', requireAuth);

// Authenticated deep readiness probe verifying live Bridge IMAP connectivity.
app.get('/ready', requireAuth, async (_req, res) => {
  try {
    const result = await imap.ping();
    res.json({ status: 'ready', imap: 'connected', mailboxes: result.mailboxes.length });
  } catch (err) {
    res.status(503).json({
      status: 'degraded',
      imap: 'unreachable',
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

/**
 * Shared handler for POST /mcp (JSON-RPC) and GET /mcp (SSE stream) using stateless transport.
 */
async function handleMcpRequest(req: express.Request, res: express.Response, body?: unknown): Promise<void> {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = buildServer();
  res.on('close', () => {
    void server.close();
    void transport.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

app.post('/mcp', async (req, res, next) => {
  try {
    await handleMcpRequest(req, res, req.body);
  } catch (err) {
    next(err);
  }
});

// SSE channel for server-initiated messages
app.get('/mcp', async (req, res, next) => {
  try {
    await handleMcpRequest(req, res);
  } catch (err) {
    next(err);
  }
});

// Method-not-allowed on unsupported verbs (e.g. DELETE in stateless mode) per MCP HTTP spec.
app.delete('/mcp', requireAuth, (_req, res) => {
  res.status(405).json({ error: 'Method Not Allowed (stateless server)' });
});

const { port } = config;
const httpServer = app.listen(port, '127.0.0.1', () => {
  console.log(`proton-mail-mcp v1.0.0 listening on 127.0.0.1:${port}`);
});

function shutdown() {
  httpServer.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
