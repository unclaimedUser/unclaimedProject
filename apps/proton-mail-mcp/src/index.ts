import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { ImapClient } from './imap.js';
import { TaskDB, type TaskStatus } from './db.js';

const config = loadConfig();
const imap = new ImapClient(config.imap);
const db = new TaskDB(config.dbPath);

/**
 * Constant-time bearer check to avoid timing side-channels on the API token.
 */
export function isAuthorized(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = Buffer.from(authHeader.slice(7), 'utf-8');
  const expected = Buffer.from(expectedToken, 'utf-8');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

// Each HTTP request gets its own McpServer + transport instance (stateless pattern).
// The shared imap/db objects are captured via closure.
function buildServer(): McpServer {
  const server = new McpServer({ name: 'proton-mail', version: '0.1.0' });

  server.tool(
    'mail_list_inbox',
    'List recent messages in the Proton Mail INBOX',
    {
      limit: z.number().int().min(1).max(100).default(20).describe('Max messages to return'),
      unread_only: z.boolean().default(false).describe('Return only unread messages'),
    },
    async ({ limit, unread_only }) => {
      try {
        const messages = await imap.listInbox(limit, unread_only);
        return { content: [{ type: 'text', text: JSON.stringify(messages, null, 2) }] };
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'mail_search_inbox',
    'Search INBOX messages by sender, subject, text, or unread status',
    {
      from: z.string().optional().describe('Sender substring or address'),
      subject: z.string().optional().describe('Subject substring'),
      text: z.string().optional().describe('Header or body text search'),
      unread_only: z.boolean().default(false).describe('Match only unread messages'),
      limit: z.number().int().min(1).max(50).default(20).describe('Max messages to return'),
    },
    async ({ from, subject, text, unread_only, limit }) => {
      try {
        const messages = await imap.searchInbox({
          from,
          subject,
          text,
          unreadOnly: unread_only,
          limit,
        });
        return { content: [{ type: 'text', text: JSON.stringify(messages, null, 2) }] };
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'mail_get_message',
    'Fetch and parse a message from INBOX by IMAP UID (returns decoded body + headers)',
    {
      uid: z.string().describe('IMAP UID of the message'),
    },
    async ({ uid }) => {
      try {
        const msg = await imap.getMessage(uid);
        if (!msg) return toError(new Error(`Message UID ${uid} not found`));
        return { content: [{ type: 'text', text: JSON.stringify(msg, null, 2) }] };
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
    },
    async ({ to, subject, body, in_reply_to }) => {
      try {
        const res = await imap.createDraft({ to, subject, body, inReplyTo: in_reply_to });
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
    'Create a tracked task tied to an email',
    {
      email_uid: z.string().describe('IMAP UID of the source email'),
      subject: z.string().describe('Task subject'),
      sender: z.string().describe('Email address of the original sender'),
      prompt: z.string().describe('Instruction for the agent handling this task'),
      horizon: z
        .string()
        .optional()
        .describe('Deadline or due-date (ISO 8601 or natural language)'),
    },
    async ({ email_uid, subject, sender, prompt, horizon }) => {
      try {
        const task = db.createTask({ email_uid, subject, sender, prompt, horizon });
        return { content: [{ type: 'text', text: JSON.stringify(task, null, 2) }] };
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'task_list',
    'List tracked tasks, optionally filtered by status',
    {
      status: z
        .enum(['open', 'proposal_ready', 'awaiting_send', 'resolved'])
        .optional()
        .describe('Filter by task status; omit to return all'),
    },
    async ({ status }) => {
      try {
        const tasks = db.listTasks(status as TaskStatus | undefined);
        return { content: [{ type: 'text', text: JSON.stringify(tasks, null, 2) }] };
      } catch (err) {
        return toError(err);
      }
    }
  );

  server.tool(
    'task_update',
    'Update a task: advance its status or attach a proposal/notes',
    {
      id: z.number().int().positive().describe('Task ID'),
      status: z
        .enum(['open', 'proposal_ready', 'awaiting_send', 'resolved'])
        .optional()
        .describe('New status (must follow allowed state-machine transitions)'),
      proposal_text: z.string().optional().describe('Draft reply text to propose for review'),
      notes: z.string().optional().describe('Free-form notes'),
    },
    async ({ id, status, proposal_text, notes }) => {
      try {
        const task = db.updateTask(id, {
          status: status as TaskStatus | undefined,
          proposal_text,
          notes,
        });
        return { content: [{ type: 'text', text: JSON.stringify(task, null, 2) }] };
      } catch (err) {
        return toError(err);
      }
    }
  );

  return server;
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
app.use(express.json());

// Unauthenticated health endpoint for systemd / cloudflared checks (exposes no mail or secrets)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'proton-mail-mcp' });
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

app.post('/mcp', async (req, res) => {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = buildServer();
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
  res.on('close', async () => {
    await server.close();
    await transport.close();
  });
});

// SSE channel for server-initiated messages
app.get('/mcp', async (req, res) => {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = buildServer();
  await server.connect(transport);
  await transport.handleRequest(req, res);
  res.on('close', async () => {
    await server.close();
    await transport.close();
  });
});

const { port } = config;
const httpServer = app.listen(port, '127.0.0.1', () => {
  console.log(`proton-mail-mcp listening on 127.0.0.1:${port}`);
});

function shutdown() {
  httpServer.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
