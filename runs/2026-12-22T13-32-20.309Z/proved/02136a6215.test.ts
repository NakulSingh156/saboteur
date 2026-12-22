import { describe, it, expect } from 'vitest';
import { decode } from '../../src/encoding';

describe('decode', () => {
  it('should not decode literal plus signs as spaces', () => {
    // encodeURIComponent('a+b') returns 'a%2Bb'
    // decodeURIComponent('a+b') returns 'a b'
    // The current decode implementation uses decodeURIComponent directly,
    // so decoding 'a+b' should return 'a+b'.
    // If the bug is introduced, it will return 'a b'.
    const input = 'a+b';
    expect(decode(input)).toBe('a+b');
  });

  it('should correctly decode percent-encoded values', () => {
    expect(decode('a%2Bb')).toBe('a+b');
    expect(decode('a%20b')).toBe('a b');
  });
});
