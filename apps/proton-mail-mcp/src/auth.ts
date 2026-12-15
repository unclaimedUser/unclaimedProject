import { timingSafeEqual } from 'node:crypto';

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
