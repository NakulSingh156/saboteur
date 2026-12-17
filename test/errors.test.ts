import { describe, it, expect } from 'vitest';
import { errnoCode } from '../src/errors.js';

describe('errnoCode', () => {
  it('should return code for objects with code property', () => {
    expect(errnoCode({ code: 'ENOENT' })).toBe('ENOENT');
  });

  it('should return undefined for other objects', () => {
    expect(errnoCode({})).toBeUndefined();
    expect(errnoCode(null)).toBeUndefined();
    expect(errnoCode(123)).toBeUndefined();
  });
});
