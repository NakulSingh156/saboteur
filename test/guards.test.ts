import { describe, it, expect } from 'vitest';
import { checkMutantDiff } from '../src/guards.js';

describe('guards', () => {
  it('should validate diff', () => {
    const diff = '--- src/a.ts\n+++ src/a.ts\n@@ -1,1 +1,1 @@\n-a\n+b';
    const check = checkMutantDiff(diff, 'src/');
    expect(check.ok).toBe(true);
  });
});
