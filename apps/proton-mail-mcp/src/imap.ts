/**
 * Proton Mail Bridge IMAP client wrapper.
 *
 * Design invariants:
 * - Connects per-operation (`withClient`) rather than holding a long-lived idle socket,
 *   because Bridge runs locally on 127.0.0.1 and polls Proton's API every ~20s without
 *   supporting true IMAP IDLE push. Short-lived connections avoid stale socket hangs.
 * - Opens read mailboxes with `{ readOnly: true }` so reading or searching never mutates
 *   `\Seen` flags unless the user explicitly inspects mail in Proton Mail.
 * - Never sends email: outbound actions only `APPEND` to the special-use `\Drafts` box.
 */

import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

export interface EmailSummary {
  uid: string;
  mailbox: string;
  subject: string;
  from: string;
  date: string;
  seen: boolean;
  messageId: string | null;
}

export interface EmailMessage {
  uid: string;
  mailbox: string;
  subject: string;
  from: string;
  replyTo: string | null;
  to: string;
  cc: string;
  date: string;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  textBody: string;
  htmlBody: string | null;
  attachments: Array<{ filename: string; contentType: string; size: number }>;
}

export interface ImapConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
}

/** Max body characters returned to the LLM so giant newsletters cannot overflow context. */
const MAX_BODY_CHARS = 32_000;

/**
 * Strip CR and LF from header values so untrusted strings cannot inject arbitrary RFC 2822 headers.
 */
export function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Extract a bare email address from a display-name string like `"Alice <alice@example.com>"`.
 * Falls back to the trimmed sanitized input if no angle-bracket address is present.
 */
export function extractEmailAddress(value: string): string {
  const clean = sanitizeHeader(value);
  const match = clean.match(/<([^<>\s]+@[^<>\s]+)>/);
  return match ? match[1] : clean;
}

/**
 * Format a References header chain by appending parentMessageId when absent and deduplicating.
 */
export function buildReferences(existingRefs: string[] | undefined, parentMessageId?: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of existingRefs ?? []) {
    const clean = sanitizeHeader(raw);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  if (parentMessageId) {
    const cleanParent = sanitizeHeader(parentMessageId);
    if (cleanParent && !seen.has(cleanParent)) {
      seen.add(cleanParent);
      out.push(cleanParent);
    }
  }
  return out;
}

/**
 * Normalize a reply subject so it starts with "Re: " without stacking "Re: Re: ...".
 */
export function ensureReplySubject(subject: string): string {
  const clean = sanitizeHeader(subject);
  if (!clean) return 'Re:';
  return /^re:/i.test(clean) ? clean : `Re: ${clean}`;
}

export class ImapClient {
  constructor(private readonly cfg: ImapConfig) {}

  private connect(): ImapFlow {
    return new ImapFlow({
      host: this.cfg.host,
      port: this.cfg.port,
      secure: false,
      // Bridge issues a self-signed certificate on localhost (127.0.0.1);
      // pinning TLS >= 1.2 without CA verification is safe strictly on loopback.
      tls: { rejectUnauthorized: false, minVersion: 'TLSv1.2' },
      auth: { user: this.cfg.user, pass: this.cfg.pass },
      logger: false,
    });
  }

  /**
   * Open an authenticated IMAP session, run `fn`, and always log out cleanly.
   */
  private async withClient<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = this.connect();
    await client.connect();
    try {
      return await fn(client);
    } finally {
      // Best-effort logout so an already-closed socket doesn't mask the real error.
      await client.logout().catch(() => {});
    }
  }

  /**
   * Verify Bridge IMAP reachability and authentication without mutating state.
   */
  async ping(): Promise<{ ok: true; mailboxes: string[] }> {
    return this.withClient(async (client) => {
      const boxes = await client.list();
      return { ok: true, mailboxes: boxes.map((b) => b.path) };
    });
  }

  /**
   * Resolve a Proton mailbox by special-use attribute or common fallback name.
   * Proton Bridge sets standard special-use flags (\Drafts, \All, \Sent, etc.).
   */
  private async resolveMailbox(client: ImapFlow, specialUse: string, fallback: string): Promise<string> {
    const boxes = await client.list();
    const byAttr = boxes.find((b) => b.specialUse === specialUse);
    if (byAttr) return byAttr.path;
    const byName = boxes.find((b) => b.path.toLowerCase() === fallback.toLowerCase());
    return byName ? byName.path : fallback;
  }

  /**
   * Map raw ImapFlow envelope metadata into a compact summary DTO.
   */
  private toSummary(
    msg: { uid: number; envelope?: { subject?: string; from?: Array<{ address?: string }>; date?: Date; messageId?: string }; flags?: Set<string> },
    mailbox: string
  ): EmailSummary {
    return {
      uid: String(msg.uid),
      mailbox,
      subject: msg.envelope?.subject ?? '(no subject)',
      from: msg.envelope?.from?.[0]?.address ?? '',
      date: msg.envelope?.date?.toISOString() ?? '',
      seen: msg.flags?.has('\\Seen') ?? false,
      messageId: msg.envelope?.messageId ?? null,
    };
  }

  async listMailboxes(): Promise<Array<{ path: string; specialUse: string | null }>> {
    return this.withClient(async (client) => {
      const boxes = await client.list();
      return boxes.map((b) => ({ path: b.path, specialUse: b.specialUse ?? null }));
    });
  }

  async listInbox(limit: number, unreadOnly: boolean, mailbox = 'INBOX'): Promise<EmailSummary[]> {
    return this.withClient(async (client) => {
      const box = await client.mailboxOpen(mailbox, { readOnly: true });
      if (!box.exists) return [];

      // When filtering unread, search via IMAP so older unread messages aren't missed
      if (unreadOnly) {
        const uids = await client.search({ seen: false }, { uid: true });
        if (!uids || uids.length === 0) return [];
        const slice = uids.slice(-limit);
        const messages: EmailSummary[] = [];
        for await (const msg of client.fetch(slice, { uid: true, envelope: true, flags: true }, { uid: true })) {
          messages.push(this.toSummary(msg, mailbox));
        }
        return messages.reverse();
      }

      const start = Math.max(1, box.exists - limit + 1);
      const messages: EmailSummary[] = [];
      for await (const msg of client.fetch(`${start}:*`, { uid: true, envelope: true, flags: true })) {
        messages.push(this.toSummary(msg, mailbox));
      }

      return messages.reverse().slice(0, limit);
    });
  }

  async searchInbox(params: {
    from?: string;
    subject?: string;
    text?: string;
    unreadOnly?: boolean;
    limit: number;
    mailbox?: string;
  }): Promise<EmailSummary[]> {
    const mailbox = params.mailbox ?? 'INBOX';
    return this.withClient(async (client) => {
      const box = await client.mailboxOpen(mailbox, { readOnly: true });
      if (!box.exists) return [];

      const query: Record<string, unknown> = {};
      if (params.from) query.from = sanitizeHeader(params.from);
      if (params.subject) query.subject = sanitizeHeader(params.subject);
      if (params.text) query.text = sanitizeHeader(params.text);
      if (params.unreadOnly) query.seen = false;
      if (Object.keys(query).length === 0) query.all = true;

      const uids = await client.search(query, { uid: true });
      if (!uids || uids.length === 0) return [];

      const slice = uids.slice(-params.limit);
      const messages: EmailSummary[] = [];
      for await (const msg of client.fetch(slice, { uid: true, envelope: true, flags: true }, { uid: true })) {
        messages.push(this.toSummary(msg, mailbox));
      }
      return messages.reverse();
    });
  }

  async getMessage(uid: string, mailbox = 'INBOX'): Promise<EmailMessage | null> {
    return this.withClient(async (client) => {
      await client.mailboxOpen(mailbox, { readOnly: true });
      const msg = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
      if (!msg || !msg.source) return null;

      return await this.parseSource(uid, mailbox, msg.envelope, msg.source);
    });
  }

  /**
   * Fetch all messages matching a thread (by Message-ID / In-Reply-To / References) across
   * INBOX and Sent so Chatbox gets full back-and-forth context.
   */
  async getThread(uid: string, mailbox = 'INBOX'): Promise<EmailMessage[]> {
    return this.withClient(async (client) => {
      await client.mailboxOpen(mailbox, { readOnly: true });
      const seed = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
      if (!seed || !seed.source) return [];

      const seedParsed = await this.parseSource(uid, mailbox, seed.envelope, seed.source);
      const threadIds = new Set<string>();
      if (seedParsed.messageId) threadIds.add(seedParsed.messageId);
      if (seedParsed.inReplyTo) threadIds.add(seedParsed.inReplyTo);
      for (const ref of seedParsed.references) threadIds.add(ref);

      if (threadIds.size === 0) return [seedParsed];

      const sentMailbox = await this.resolveMailbox(client, '\\Sent', 'Sent');
      const searchBoxes = Array.from(new Set([mailbox, 'INBOX', sentMailbox]));
      const collected = new Map<string, EmailMessage>();
      if (seedParsed.messageId) collected.set(seedParsed.messageId, seedParsed);

      for (const boxName of searchBoxes) {
        try {
          const opened = await client.mailboxOpen(boxName, { readOnly: true });
          if (!opened.exists) continue;

          const matchedUids = new Set<number>();
          for (const msgId of threadIds) {
            for (const headerName of ['message-id', 'in-reply-to', 'references']) {
              const found = await client.search(
                { header: { [headerName]: sanitizeHeader(msgId) } },
                { uid: true }
              );
              for (const u of found || []) matchedUids.add(u);
            }
          }

          if (matchedUids.size === 0) continue;
          // Cap per-mailbox fetch at 25 messages so massive threads remain responsive.
          const uidList = Array.from(matchedUids).slice(-25);
          for await (const m of client.fetch(uidList, { envelope: true, source: true }, { uid: true })) {
            if (!m.source) continue;
            const parsed = await this.parseSource(String(m.uid), boxName, m.envelope, m.source);
            const dedupeKey = parsed.messageId ?? `${boxName}:${parsed.uid}`;
            if (!collected.has(dedupeKey)) collected.set(dedupeKey, parsed);
          }
        } catch {
          // Skip mailboxes that fail to open (e.g. Sent absent on fresh accounts)
        }
      }

      return Array.from(collected.values()).sort((a, b) => a.date.localeCompare(b.date));
    });
  }

  async createDraft(params: {
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string;
    references?: string[];
  }): Promise<{ draftsMailbox: string }> {
    return this.withClient(async (client) => {
      const draftsMailbox = await this.resolveMailbox(client, '\\Drafts', 'Drafts');
      const lines = [
        `From: <${extractEmailAddress(this.cfg.user)}>`,
        `To: <${extractEmailAddress(params.to)}>`,
        `Subject: ${sanitizeHeader(params.subject)}`,
        `Date: ${new Date().toUTCString()}`,
        `MIME-Version: 1.0`,
        `Content-Type: text/plain; charset=utf-8`,
      ];
      if (params.inReplyTo) {
        const replyId = sanitizeHeader(params.inReplyTo);
        const refs = buildReferences(params.references, replyId);
        lines.push(`In-Reply-To: ${replyId}`);
        lines.push(`References: ${refs.join(' ')}`);
      }
      // RFC 2822 requires CRLF line endings for IMAP APPEND.
      lines.push('', params.body.replace(/\r?\n/g, '\r\n'));

      await client.append(draftsMailbox, Buffer.from(lines.join('\r\n'), 'utf-8'), ['\\Draft', '\\Seen']);
      return { draftsMailbox };
    });
  }

  private async parseSource(
    uid: string,
    mailbox: string,
    envelope: {
      subject?: string;
      from?: Array<{ address?: string }>;
      to?: Array<{ address?: string }>;
      date?: Date;
      messageId?: string;
    } | undefined,
    source: Buffer
  ): Promise<EmailMessage> {
    const parsed = await simpleParser(source);
    const refs = Array.isArray(parsed.references)
      ? parsed.references
      : parsed.references
        ? [parsed.references]
        : [];

    const formatAddrList = (field: unknown, fallback?: Array<{ address?: string }>): string => {
      const obj = field as { text?: string } | undefined;
      if (obj?.text) return obj.text;
      return (fallback ?? [])
        .map((a) => a.address)
        .filter((a): a is string => typeof a === 'string')
        .join(', ');
    };

    return {
      uid,
      mailbox,
      subject: parsed.subject ?? envelope?.subject ?? '',
      from: parsed.from?.text ?? envelope?.from?.[0]?.address ?? '',
      replyTo: formatAddrList(parsed.replyTo) || null,
      to: formatAddrList(parsed.to, envelope?.to),
      cc: formatAddrList(parsed.cc),
      date: (parsed.date ?? envelope?.date)?.toISOString() ?? '',
      messageId: parsed.messageId ?? envelope?.messageId ?? null,
      inReplyTo: parsed.inReplyTo ?? null,
      references: refs,
      textBody: (parsed.text ?? '').slice(0, MAX_BODY_CHARS),
      htmlBody: parsed.text ? null : typeof parsed.html === 'string' ? parsed.html.slice(0, MAX_BODY_CHARS) : null,
      attachments: (parsed.attachments ?? []).map((att) => ({
        filename: att.filename ?? 'unnamed',
        contentType: att.contentType,
        size: att.size,
      })),
    };
  }
}
