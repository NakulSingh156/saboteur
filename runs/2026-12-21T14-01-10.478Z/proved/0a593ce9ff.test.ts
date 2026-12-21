import { describe, it, expect } from 'vitest';
import { parseAuth } from '../../src/parse';

describe('parseAuth', () => {
  it('should return an empty password when no password is provided', () => {
    const result = parseAuth('username');
    expect(result.username).toBe('username');
    expect(result.password).toBe('');
  });

  it('should return the correct username and password when both are provided', () => {
    const result = parseAuth('user:pass');
    expect(result.username).toBe('user');
    expect(result.password).toBe('pass');
  });

  it('should handle empty input', () => {
    const result = parseAuth('');
    expect(result.username).toBe('');
    expect(result.password).toBe('');
  });
});
