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
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  return {
    imap: {
      host: process.env.IMAP_HOST!,
      port: Number(process.env.IMAP_PORT ?? '1143'),
      user: process.env.IMAP_USER!,
      pass: process.env.IMAP_PASS!,
    },
    mcpAuthToken: process.env.MCP_AUTH_TOKEN!,
    port: Number(process.env.PORT ?? '3000'),
    dbPath: process.env.DB_PATH ?? './tasks.db',
  };
}
