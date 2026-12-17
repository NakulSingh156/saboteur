import { describe, it, expect } from 'vitest';
import { morningReport } from '../src/report.js';

describe('report', () => {
  it('generates markdown report', () => {
    const events = [
      { kind: 'mutant_killed' },
      { kind: 'mutant_survived' },
      { kind: 'test_proved', mutantId: 1, file: 'f.ts', description: 'desc', testPath: 't.ts' },
      { kind: 'pr_opened', mutantId: 1, url: 'http://pr' }
    ];
    const report = morningReport(events as any, {} as any);
    expect(report).toContain('Proved Blind Spots');
    expect(report).toContain('http://pr');
  });
});
