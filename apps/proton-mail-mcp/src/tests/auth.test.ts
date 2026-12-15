import { describe, it, expect } from 'vitest';
import { isAuthorized } from '../index.js';

describe('isAuthorized', () => {
  it('accepts an exact Bearer token match', () => {
    expect(isAuthorized('Bearer super-secret-token', 'super-secret-token')).toBe(true);
  });

  it('rejects missing header', () => {
    expect(isAuthorized(undefined, 'super-secret-token')).toBe(false);
  });

  it('rejects non-Bearer scheme', () => {
    expect(isAuthorized('Basic super-secret-token', 'super-secret-token')).toBe(false);
  });

  it('rejects wrong token of same length', () => {
    expect(isAuthorized('Bearer super-secret-tokeX', 'super-secret-token')).toBe(false);
  });

  it('rejects wrong token of different length', () => {
    expect(isAuthorized('Bearer short', 'super-secret-token')).toBe(false);
  });
});
