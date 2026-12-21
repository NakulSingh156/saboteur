import { describe, it, expect } from 'vitest';
import { parseAuth } from '../../src/parse';

describe('parseAuth', () => {
  it('correctly parses empty password when not provided', () => {
    const result = parseAuth('username');
    expect(result.username).toBe('username');
    expect(result.password).toBe('');
  });

  it('correctly parses empty password when colon is present', () => {
    const result = parseAuth('username:');
    expect(result.username).toBe('username');
    expect(result.password).toBe('');
  });

  it('correctly parses both username and password', () => {
    const result = parseAuth('user:pass');
    expect(result.username).toBe('user');
    expect(result.password).toBe('pass');
  });
});
