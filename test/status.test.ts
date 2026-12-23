import { describe, it, expect } from 'vitest';
import { statusText } from '../src/status.js';
import { Checkpoint } from '../src/checkpoint.js';

describe('statusText', () => {
  it('returns "no run yet" when checkpoint is undefined', () => {
    expect(statusText(undefined)).toBe('no run yet');
  });

  it('formats checkpoint correctly with basic stats and phase', () => {
    const cp: Checkpoint = {
      runId: '2026-12-17T21-32-14.451Z',
      startedAt: '2026-12-17T21:32:14.451Z',
      cycle: 3,
      phase: 'hunt',
      spentUsd: 0.25,
      stats: { planted: 5, killed: 3, survived: 1, proved: 1, parked: 0, prs: 0 },
    };

    const text = statusText(cp);
    expect(text).toContain('Night: 2026-12-17T21-32-14.451Z');
    expect(text).toContain('Step: Cycle 3, Phase hunt');
    expect(text).toContain('Totals: planted 5, killed 3, survived 1, proved 1, parked 0, prs 0');
  });

  it('includes file and bug description when current mutant is present', () => {
    const cp: Checkpoint = {
      runId: '2026-12-17T21-32-14.451Z',
      startedAt: '2026-12-17T21:32:14.451Z',
      cycle: 5,
      phase: 'sabotage',
      spentUsd: 0.5,
      current: {
        mutantId: '50cb400284',
        file: 'src/parse.ts',
        kind: 'synthetic',
        description: 'Missing default auth fallback',
        attempts: 1,
      },
      stats: { planted: 10, killed: 5, survived: 2, proved: 2, parked: 1, prs: 0 },
    };

    const text = statusText(cp);
    expect(text).toContain('Night: 2026-12-17T21-32-14.451Z');
    expect(text).toContain('Step: Cycle 5, Phase sabotage (Mutant: 50cb400284)');
    expect(text).toContain('File: src/parse.ts');
    expect(text).toContain('Bug: Missing default auth fallback');
    expect(text).toContain('Totals: planted 10, killed 5, survived 2, proved 2, parked 1, prs 0');
  });

  it('reports "Bug: not planted yet" when sabotage phase has no mutant', () => {
    const cp: Checkpoint = {
      runId: '2026-12-17T21-32-14.451Z',
      startedAt: '2026-12-17T21:32:14.451Z',
      cycle: 1,
      phase: 'sabotage',
      spentUsd: 0.1,
      current: {
        mutantId: '',
        file: 'src/punycode.ts',
        kind: 'synthetic',
        description: 'lines:101,issues:0,survival:0.00,new:1',
        attempts: 0,
      },
      stats: { planted: 0, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 },
    };

    const text = statusText(cp);
    expect(text).toContain('Step: Cycle 1, Phase sabotage');
    expect(text).toContain('File: src/punycode.ts');
    expect(text).toContain('Bug: not planted yet');
    expect(text).not.toContain('Mutant:');
    expect(text).not.toContain('lines:101');
  });

  it('formats checkpoint correctly for referee phase with no description', () => {
    const cp: Checkpoint = {
      runId: '2026-12-17T21-32-14.451Z',
      startedAt: '2026-12-17T21:32:14.451Z',
      cycle: 2,
      phase: 'referee',
      spentUsd: 0.15,
      current: {
        mutantId: 'abc123def4',
        file: 'src/url.ts',
        kind: 'resurrection',
        description: '',
        attempts: 0,
      },
      stats: { planted: 1, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 },
    };

    const text = statusText(cp);
    expect(text).toContain('Step: Cycle 2, Phase referee (Mutant: abc123def4)');
    expect(text).toContain('File: src/url.ts');
    expect(text).toContain('Bug kind: resurrection');
    expect(text).not.toContain('not planted yet');
  });
});
