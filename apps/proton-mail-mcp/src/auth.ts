/**
 * HTTP Bearer token verification helper.
 *
 * Kept pure (no config side effects) so unit tests and HTTP middleware share
 * the exact same comparison logic.
 */

import { timingSafeEqual } from 'node:crypto';

/**
 * Constant-time Bearer token check to avoid timing side-channels against the API secret.
 *
 * Note: timingSafeEqual throws on mismatched buffer lengths, so length is checked
 * explicitly first (token length is not secret for a fixed 256-bit hex token).
 */
export function isAuthorized(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = Buffer.from(authHeader.slice(7), 'utf-8');
  const expected = Buffer.from(expectedToken, 'utf-8');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}
