import { describe, it, expect } from 'vitest';
import { recordOutcome } from '../src/memory.js';

describe('Memory', () => {
  it('should record outcome', () => {
    const memory = { version: 1 as const, files: {}, patterns: [] };
    const updated = recordOutcome(memory, 'src/exec.ts', 'bug', 'killed', '2025-01-01');
    expect(updated.files['src/exec.ts'].killed).toBe(1);
  });
});
