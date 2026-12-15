import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

export interface EmailSummary {
  uid: string;
  subject: string;
  from: string;
  date: string;
  seen: boolean;
}

export interface EmailMessage {
  uid: string;
  subject: string;
  from: string;
  to: string;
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

/**
 * Strip CR and LF from header values so untrusted strings cannot inject arbitrary RFC 2822 headers.
 */
export function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export class ImapClient {
  constructor(private readonly cfg: ImapConfig) {}

  private connect(): ImapFlow {
    return new ImapFlow({
      host: this.cfg.host,
      port: this.cfg.port,
      secure: false,
      // Bridge issues a self-signed certificate on localhost (127.0.0.1)
      tls: { rejectUnauthorized: false, minVersion: 'TLSv1.2' },
      auth: { user: this.cfg.user, pass: this.cfg.pass },
      logger: false,
    });
  }

  /**
   * Resolve a Proton mailbox by special-use attribute or common fallback name.
   * Proton Bridge sets standard special-use flags (\Drafts, \All, etc.).
   */
  private async resolveMailbox(client: ImapFlow, specialUse: string, fallback: string): Promise<string> {
    const boxes = await client.list();
    const byAttr = boxes.find((b) => b.specialUse === specialUse);
    if (byAttr) return byAttr.path;
    const byName = boxes.find((b) => b.path.toLowerCase() === fallback.toLowerCase());
    return byName ? byName.path : fallback;
  }

  async listInbox(limit: number, unreadOnly: boolean): Promise<EmailSummary[]> {
    const client = this.connect();
    await client.connect();
    try {
      const mailbox = await client.mailboxOpen('INBOX', { readOnly: true });
      if (!mailbox.exists) return [];

      // When filtering unread, search via IMAP so older unread messages aren't missed
      if (unreadOnly) {
        const uids = await client.search({ seen: false }, { uid: true });
        if (!uids || uids.length === 0) return [];
        const slice = uids.slice(-limit);
        const messages: EmailSummary[] = [];
        for await (const msg of client.fetch(slice, { uid: true, envelope: true, flags: true }, { uid: true })) {
          messages.push({
            uid: String(msg.uid),
            subject: msg.envelope?.subject ?? '(no subject)',
            from: msg.envelope?.from?.[0]?.address ?? '',
            date: msg.envelope?.date?.toISOString() ?? '',
            seen: msg.flags?.has('\\Seen') ?? false,
          });
        }
        return messages.reverse();
      }

      const start = Math.max(1, mailbox.exists - limit + 1);
      const messages: EmailSummary[] = [];

      for await (const msg of client.fetch(`${start}:*`, {
        uid: true,
        envelope: true,
        flags: true,
      })) {
        messages.push({
          uid: String(msg.uid),
          subject: msg.envelope?.subject ?? '(no subject)',
          from: msg.envelope?.from?.[0]?.address ?? '',
          date: msg.envelope?.date?.toISOString() ?? '',
          seen: msg.flags?.has('\\Seen') ?? false,
        });
      }

      return messages.reverse().slice(0, limit);
    } finally {
      await client.logout();
    }
  }

  async searchInbox(params: {
    from?: string;
    subject?: string;
    text?: string;
    unreadOnly?: boolean;
    limit: number;
  }): Promise<EmailSummary[]> {
    const client = this.connect();
    await client.connect();
    try {
      const mailbox = await client.mailboxOpen('INBOX', { readOnly: true });
      if (!mailbox.exists) return [];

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
        messages.push({
          uid: String(msg.uid),
          subject: msg.envelope?.subject ?? '(no subject)',
          from: msg.envelope?.from?.[0]?.address ?? '',
          date: msg.envelope?.date?.toISOString() ?? '',
          seen: msg.flags?.has('\\Seen') ?? false,
        });
      }
      return messages.reverse();
    } finally {
      await client.logout();
    }
  }

  async getMessage(uid: string): Promise<EmailMessage | null> {
    const client = this.connect();
    await client.connect();
    try {
      await client.mailboxOpen('INBOX', { readOnly: true });
      const msg = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
      if (!msg || !msg.source) return null;

      const parsed = await simpleParser(msg.source);
      const refs = Array.isArray(parsed.references)
        ? parsed.references
        : parsed.references
          ? [parsed.references]
          : [];

      return {
        uid,
        subject: parsed.subject ?? msg.envelope?.subject ?? '',
        from: parsed.from?.text ?? msg.envelope?.from?.[0]?.address ?? '',
        to: (msg.envelope?.to ?? [])
          .map((a: { address?: string }) => a.address)
          .filter((a): a is string => typeof a === 'string')
          .join(', '),
        date: (parsed.date ?? msg.envelope?.date)?.toISOString() ?? '',
        messageId: parsed.messageId ?? msg.envelope?.messageId ?? null,
        inReplyTo: parsed.inReplyTo ?? null,
        references: refs,
        // Cap huge newsletters/bodies so LLM context is never blown up
        textBody: (parsed.text ?? '').slice(0, 32_000),
        htmlBody: parsed.text ? null : (typeof parsed.html === 'string' ? parsed.html.slice(0, 32_000) : null),
        attachments: (parsed.attachments ?? []).map((att) => ({
          filename: att.filename ?? 'unnamed',
          contentType: att.contentType,
          size: att.size,
        })),
      };
    } finally {
      await client.logout();
    }
  }

  async createDraft(params: {
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string;
  }): Promise<{ draftsMailbox: string }> {
    const client = this.connect();
    await client.connect();
    try {
      const draftsMailbox = await this.resolveMailbox(client, '\\Drafts', 'Drafts');
      const lines = [
        `From: <${sanitizeHeader(this.cfg.user)}>`,
        `To: <${sanitizeHeader(params.to)}>`,
        `Subject: ${sanitizeHeader(params.subject)}`,
        `Date: ${new Date().toUTCString()}`,
        `MIME-Version: 1.0`,
        `Content-Type: text/plain; charset=utf-8`,
      ];
      if (params.inReplyTo) {
        const ref = sanitizeHeader(params.inReplyTo);
        lines.push(`In-Reply-To: ${ref}`);
        lines.push(`References: ${ref}`);
      }
      lines.push('', params.body.replace(/\r?\n/g, '\r\n'));

      await client.append(draftsMailbox, Buffer.from(lines.join('\r\n'), 'utf-8'), ['\\Draft', '\\Seen']);
      return { draftsMailbox };
    } finally {
      await client.logout();
    }
  }
}
