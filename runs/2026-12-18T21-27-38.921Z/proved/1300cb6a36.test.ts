import { describe, it, expect } from 'vitest';
import { withFragment } from '../../src';

describe('withFragment', () => {
  it('returns input unchanged when hash is empty string', () => {
    const input = '/foo';
    expect(withFragment(input, '')).toBe(input);
  });

  it('returns input unchanged when hash is undefined', () => {
    const input = '/foo';
    expect(withFragment(input, undefined as unknown as string)).toBe(input);
  });

  it('returns input unchanged when hash is null', () => {
    const input = '/foo';
    expect(withFragment(input, null as unknown as string)).toBe(input);
  });

  it('returns input unchanged when hash is "#"', () => {
    const input = '/foo';
    expect(withFragment(input, '#')).toBe(input);
  });

  it('adds fragment when hash is a normal string', () => {
    expect(withFragment('/foo', 'bar')).toBe('/foo#bar');
  });

  it('replaces existing fragment when hash is a normal string', () => {
    expect(withFragment('/foo#old', 'new')).toBe('/foo#new');
  });
});