import { describe, it, expect } from 'vitest';
import { $URL } from '../../src/url';

describe('$URL searchParams', () => {
  it('should stringify non-string query values as JSON', () => {
    const url = new $URL('http://example.com');
    url.query.foo = { bar: 123 } as any;
    url.query.baz = 456 as any;
    url.query.qux = true as any;

    const params = url.searchParams;
    
    expect(params.get('foo')).toBe(JSON.stringify({ bar: 123 }));
    expect(params.get('baz')).toBe('456');
    expect(params.get('qux')).toBe('true');
  });
});
