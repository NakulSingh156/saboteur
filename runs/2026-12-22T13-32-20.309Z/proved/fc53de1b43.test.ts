import { describe, it, expect } from 'vitest';
import { parseURL, stringifyParsedURL } from '../../src/parse';

describe('parseURL and stringifyParsedURL', () => {
  it('should correctly handle protocol-relative URLs', () => {
    const url = '//example.com/path';
    const parsed = parseURL(url);
    
    // In current implementation:
    // protocol will be empty
    // [protocolRelative] will be true (!"")
    
    expect(parsed.protocol).toBe('');
    
    // Check if the symbol exists and is true
    const protocolRelative = Symbol.for("ufo:protocolRelative");
    expect(parsed[protocolRelative]).toBe(true);
    
    // Check if stringify handles it correctly
    expect(stringifyParsedURL(parsed)).toBe('//example.com/path');
  });

  it('should correctly handle absolute URLs', () => {
    const url = 'https://example.com/path';
    const parsed = parseURL(url);
    
    // In current implementation:
    // protocol will be 'https:'
    // [protocolRelative] will be false
    
    expect(parsed.protocol).toBe('https:');
    
    const protocolRelative = Symbol.for("ufo:protocolRelative");
    expect(parsed[protocolRelative]).toBe(false);
    
    expect(stringifyParsedURL(parsed)).toBe('https://example.com/path');
  });
});
