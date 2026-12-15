/**
 * Runtime configuration loader for proton-mail-mcp.
 *
 * Centralizes environment variable validation so invalid or incomplete VPS
 * configurations fail fast at startup rather than mid-request during IMAP calls.
 */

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

/**
 * Parse and validate an integer TCP port from an environment string.
 */
function parsePort(raw: string | undefined, fallback: number, name: string): number {
  const value = Number(raw ?? String(fallback));
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid ${name}: ${raw}`);
  }
  return value;
}

/**
 * Load and validate required environment variables.
 *
 * Throws a descriptive error listing every missing variable so operators can
 * fix `.env` in a single pass.
 */
export function loadConfig(): Config {
  const required = ['IMAP_HOST', 'IMAP_USER', 'IMAP_PASS', 'MCP_AUTH_TOKEN'] as const;
  const missing = required.filter((k) => !process.env[k] || process.env[k]!.trim() === '');
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  return {
    imap: {
      host: process.env.IMAP_HOST!.trim(),
      port: parsePort(process.env.IMAP_PORT, 1143, 'IMAP_PORT'),
      user: process.env.IMAP_USER!.trim(),
      // Do not trim IMAP_PASS: Bridge-generated secrets should be preserved verbatim.
      pass: process.env.IMAP_PASS!,
    },
    mcpAuthToken: process.env.MCP_AUTH_TOKEN!.trim(),
    port: parsePort(process.env.PORT, 3000, 'PORT'),
    dbPath: process.env.DB_PATH?.trim() || './tasks.db',
  };
}
