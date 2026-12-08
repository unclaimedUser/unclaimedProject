import { ImapFlow } from 'imapflow';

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
  source: string;
}

export interface ImapConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
}

export class ImapClient {
  constructor(private readonly cfg: ImapConfig) {}

  private connect(): ImapFlow {
    return new ImapFlow({
      host: this.cfg.host,
      port: this.cfg.port,
      secure: false,
      // Bridge issues a self-signed certificate on localhost
      tls: { rejectUnauthorized: false },
      auth: { user: this.cfg.user, pass: this.cfg.pass },
      logger: false,
    });
  }

  async listInbox(limit: number, unreadOnly: boolean): Promise<EmailSummary[]> {
    const client = this.connect();
    await client.connect();
    try {
      const mailbox = await client.mailboxOpen('INBOX');
      if (!mailbox.exists) return [];

      // Fetch up to the last 100 messages; filter and slice down to limit
      const start = Math.max(1, mailbox.exists - 100 + 1);
      const messages: EmailSummary[] = [];

      for await (const msg of client.fetch(`${start}:*`, {
        uid: true,
        envelope: true,
        flags: true,
      })) {
        const seen = msg.flags?.has('\\Seen') ?? false;
        if (unreadOnly && seen) continue;
        messages.push({
          uid: String(msg.uid),
          subject: msg.envelope?.subject ?? '(no subject)',
          from: msg.envelope?.from?.[0]?.address ?? '',
          date: msg.envelope?.date?.toISOString() ?? '',
          seen,
        });
      }

      // Reverse so newest is first; then cap at limit
      return messages.reverse().slice(0, limit);
    } finally {
      await client.logout();
    }
  }

  async getMessage(uid: string): Promise<EmailMessage | null> {
    const client = this.connect();
    await client.connect();
    try {
      await client.mailboxOpen('INBOX');
      const msg = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
      if (!msg) return null;

      return {
        uid,
        subject: msg.envelope?.subject ?? '',
        from: msg.envelope?.from?.[0]?.address ?? '',
        to: (msg.envelope?.to ?? [])
          .map((a: { address?: string }) => a.address)
          .filter((a): a is string => typeof a === 'string')
          .join(', '),
        date: msg.envelope?.date?.toISOString() ?? '',
        messageId: msg.envelope?.messageId ?? null,
        // Raw RFC 2822 source; callers can parse MIME as needed
        source: msg.source?.toString('utf-8') ?? '',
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
  }): Promise<void> {
    const client = this.connect();
    await client.connect();
    try {
      const lines = [
        `From: <${this.cfg.user}>`,
        `To: <${params.to}>`,
        `Subject: ${params.subject}`,
        `Date: ${new Date().toUTCString()}`,
        `MIME-Version: 1.0`,
        `Content-Type: text/plain; charset=utf-8`,
      ];
      if (params.inReplyTo) {
        lines.push(`In-Reply-To: ${params.inReplyTo}`);
        lines.push(`References: ${params.inReplyTo}`);
      }
      lines.push('', params.body);

      await client.append('Drafts', Buffer.from(lines.join('\r\n')), ['\\Draft', '\\Seen']);
    } finally {
      await client.logout();
    }
  }
}
