export interface Config {
  imap: {
    host: string;
    port: number;
    user: string;
    pass: string;
  };
  mcpAuthToken: string;
  port: number;
  dbPath: string;
}

export function loadConfig(): Config {
  const required = ['IMAP_HOST', 'IMAP_USER', 'IMAP_PASS', 'MCP_AUTH_TOKEN'] as const;
  const missing = required.filter((k) => !process.env[k] || process.env[k]!.trim() === '');
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const imapPort = Number(process.env.IMAP_PORT ?? '1143');
  if (!Number.isInteger(imapPort) || imapPort < 1 || imapPort > 65535) {
    throw new Error(`Invalid IMAP_PORT: ${process.env.IMAP_PORT}`);
  }

  const port = Number(process.env.PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${process.env.PORT}`);
  }

  return {
    imap: {
      host: process.env.IMAP_HOST!.trim(),
      port: imapPort,
      user: process.env.IMAP_USER!.trim(),
      pass: process.env.IMAP_PASS!,
    },
    mcpAuthToken: process.env.MCP_AUTH_TOKEN!.trim(),
    port,
    dbPath: process.env.DB_PATH?.trim() || './tasks.db',
  };
}
