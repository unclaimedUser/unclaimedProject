import { describe, it, expect, afterEach } from 'vitest';
import { loadConfig } from '../config.js';
import { buildReferences, ensureReplySubject, extractEmailAddress, sanitizeHeader } from '../imap.js';

const BASE_ENV = {
  IMAP_HOST: '127.0.0.1',
  IMAP_USER: 'user@protonmail.com',
  IMAP_PASS: 'bridge-pass',
  MCP_AUTH_TOKEN: 'secret-token',
};

const ALL_KEYS = ['IMAP_HOST', 'IMAP_PORT', 'IMAP_USER', 'IMAP_PASS', 'MCP_AUTH_TOKEN', 'PORT', 'DB_PATH'];

/** Temporarily set env vars, run fn, restore originals. */
function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('loadConfig', () => {
  afterEach(() => {
    for (const k of ALL_KEYS) delete process.env[k];
  });

  it('loads a valid config from env vars', () => {
    withEnv(BASE_ENV, () => {
      const cfg = loadConfig();
      expect(cfg.imap.host).toBe('127.0.0.1');
      expect(cfg.imap.user).toBe('user@protonmail.com');
      expect(cfg.imap.pass).toBe('bridge-pass');
      expect(cfg.mcpAuthToken).toBe('secret-token');
    });
  });

  it('defaults IMAP_PORT to 1143', () => {
    withEnv({ ...BASE_ENV, IMAP_PORT: undefined }, () => {
      expect(loadConfig().imap.port).toBe(1143);
    });
  });

  it('defaults PORT to 3000', () => {
    withEnv({ ...BASE_ENV, PORT: undefined }, () => {
      expect(loadConfig().port).toBe(3000);
    });
  });

  it('defaults DB_PATH to ./tasks.db', () => {
    withEnv({ ...BASE_ENV, DB_PATH: undefined }, () => {
      expect(loadConfig().dbPath).toBe('./tasks.db');
    });
  });

  it('respects custom IMAP_PORT', () => {
    withEnv({ ...BASE_ENV, IMAP_PORT: '1993' }, () => {
      expect(loadConfig().imap.port).toBe(1993);
    });
  });

  it('respects custom PORT', () => {
    withEnv({ ...BASE_ENV, PORT: '8080' }, () => {
      expect(loadConfig().port).toBe(8080);
    });
  });

  it('respects custom DB_PATH', () => {
    withEnv({ ...BASE_ENV, DB_PATH: '/var/data/tasks.db' }, () => {
      expect(loadConfig().dbPath).toBe('/var/data/tasks.db');
    });
  });

  it('throws when IMAP_HOST is missing', () => {
    withEnv({ ...BASE_ENV, IMAP_HOST: undefined }, () => {
      expect(() => loadConfig()).toThrow('IMAP_HOST');
    });
  });

  it('throws when IMAP_USER is missing', () => {
    withEnv({ ...BASE_ENV, IMAP_USER: undefined }, () => {
      expect(() => loadConfig()).toThrow('IMAP_USER');
    });
  });

  it('throws when IMAP_PASS is missing', () => {
    withEnv({ ...BASE_ENV, IMAP_PASS: undefined }, () => {
      expect(() => loadConfig()).toThrow('IMAP_PASS');
    });
  });

  it('throws when MCP_AUTH_TOKEN is missing', () => {
    withEnv({ ...BASE_ENV, MCP_AUTH_TOKEN: undefined }, () => {
      expect(() => loadConfig()).toThrow('MCP_AUTH_TOKEN');
    });
  });

  it('rejects non-numeric or out-of-range ports', () => {
    withEnv({ ...BASE_ENV, PORT: 'not-a-port' }, () => {
      expect(() => loadConfig()).toThrow('Invalid PORT');
    });
    withEnv({ ...BASE_ENV, IMAP_PORT: '99999' }, () => {
      expect(() => loadConfig()).toThrow('Invalid IMAP_PORT');
    });
  });

  it('error message names all missing vars', () => {
    withEnv({ IMAP_HOST: undefined, IMAP_USER: undefined, IMAP_PASS: undefined, MCP_AUTH_TOKEN: undefined }, () => {
      expect(() => loadConfig()).toThrow(/IMAP_HOST.*IMAP_USER.*IMAP_PASS.*MCP_AUTH_TOKEN/);
    });
  });
});

describe('email header helpers', () => {
  it('strips CR/LF sequences to prevent header injection', () => {
    expect(sanitizeHeader('Hello\r\nBcc: attacker@evil.com')).toBe('Hello Bcc: attacker@evil.com');
  });

  it('extracts bare email address from display-name format', () => {
    expect(extractEmailAddress('Alice Example <alice@example.com>')).toBe('alice@example.com');
    expect(extractEmailAddress('alice@example.com')).toBe('alice@example.com');
  });

  it('builds deduplicated References chains', () => {
    expect(buildReferences(['<a@x>', '<b@x>', '<a@x>\r\n'], '<c@x>')).toEqual([
      '<a@x>',
      '<b@x>',
      '<c@x>',
    ]);
  });

  it('prepends Re: without stacking', () => {
    expect(ensureReplySubject('Invoice Q4')).toBe('Re: Invoice Q4');
    expect(ensureReplySubject('Re: Invoice Q4')).toBe('Re: Invoice Q4');
    expect(ensureReplySubject('RE: Invoice Q4')).toBe('RE: Invoice Q4');
  });
});
