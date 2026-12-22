import { describe, it, expect } from 'vitest';
import { morningReport } from '../src/report.js';
import { RunEvent } from '../src/runlog.js';
import { Memory } from '../src/memory.js';

describe('report', () => {
  it('generates markdown report with real event types', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      { ts: '2024-01-01T00:00:01.000Z', runId: 'run1', cycle: 1, type: 'mutant_killed', data: {} },
      { ts: '2024-01-01T00:00:02.000Z', runId: 'run1', cycle: 1, type: 'mutant_survived', data: {} },
      { ts: '2024-01-01T00:00:03.000Z', runId: 'run1', cycle: 1, type: 'mutant_parked', data: {} },
      { ts: '2024-01-01T00:00:04.000Z', runId: 'run1', cycle: 1, type: 'test_proved', data: { mutantId: 1, file: 'f.ts', description: 'desc', testPath: 't.ts' } },
      { ts: '2024-01-01T00:00:05.000Z', runId: 'run1', cycle: 1, type: 'pr_opened', data: { mutantId: 1, url: 'http://pr' } },
      { ts: '2024-01-01T00:00:10.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = { version: 1, files: {}, patterns: [] };
    const report = morningReport(events, memory);
    expect(report).toContain('Proved Blind Spots');
    expect(report).toContain('http://pr');
    expect(report).toContain('1 silent way your code could break was found tonight');
    expect(report).toContain('Killed: 1, Survived: 1, Parked: 1');
    expect(report).toContain('Duration: 10.0s');
  });

  it('handles empty night', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 0, type: 'run_started', data: {} },
      { ts: '2024-01-01T00:00:05.000Z', runId: 'run1', cycle: 0, type: 'run_finished', data: {} },
    ];
    const memory: Memory = { version: 1, files: {}, patterns: [] };
    const report = morningReport(events, memory);
    expect(report).toContain('0 silent ways');
    expect(report).toContain('Test-suite strength: 0.0%');
    expect(report).toContain('Killed: 0, Survived: 0, Parked: 0');
    expect(report).toContain('Duration: 5.0s');
  });

  it('includes top survival rates from memory', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      { ts: '2024-01-01T00:00:01.000Z', runId: 'run1', cycle: 1, type: 'test_proved', data: { mutantId: 1, file: 'a.ts', description: 'bug', testPath: 'test.ts' } },
      { ts: '2024-01-01T00:00:02.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = {
      version: 1,
      files: {
        'high.ts': { planted: 10, killed: 2, survived: 8, proved: 0, parked: 0 },
        'low.ts': { planted: 10, killed: 8, survived: 2, proved: 0, parked: 0 },
      },
      patterns: [],
    };
    const report = morningReport(events, memory);
    expect(report).toContain('Top Survival Rates');
    expect(report).toContain('high.ts');
    expect(report).toContain('80.0%');
    expect(report).toContain('low.ts');
    expect(report).toContain('20.0%');
  });

  it('handles multiple proved blind spots heading', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      { ts: '2024-01-01T00:00:01.000Z', runId: 'run1', cycle: 1, type: 'test_proved', data: { mutantId: 1, file: 'f1.ts', description: 'desc1', testPath: 't1.ts' } },
      { ts: '2024-01-01T00:00:02.000Z', runId: 'run1', cycle: 1, type: 'test_proved', data: { mutantId: 2, file: 'f2.ts', description: 'desc2', testPath: 't2.ts' } },
      { ts: '2024-01-01T00:00:05.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = { version: 1, files: {}, patterns: [] };
    const report = morningReport(events, memory);
    expect(report).toContain('# 2 silent ways your code could break were found tonight');
  });

  it('correctly counts parked mutants (string ids, distinct cycles, proved vs unproved)', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      // Same mutantId parked in cycle 3 and again in cycle 9 -> counts as 2
      { ts: '2024-01-01T00:00:01.000Z', runId: 'run1', cycle: 3, type: 'mutant_parked', data: { mutantId: 'mut-1' } },
      { ts: '2024-01-01T00:00:02.000Z', runId: 'run1', cycle: 9, type: 'mutant_parked', data: { mutantId: 'mut-1' } },
      // Mutant parked in cycle 3 and proved in cycle 9 -> counts as 1 (proved in cycle 9, parked in cycle 3) wait, prompt says: "a case where it is parked in cycle 3 and proved in cycle 9 and counts as 1"
      // Wait, if it is parked in cycle 3 and proved in cycle 9, does it count as parked or not?
      // "a pair is parked when it has a 'mutant_parked' or 'test_failed_proof' event and no 'test_proved' event with the same cycle and mutantId."
      // Ah, "same cycle and mutantId"! So parked in cycle 3 and proved in cycle 9 means cycle 3 has mutant_parked for mut-2, and cycle 9 has test_proved for mut-2. Since cycle 3 has no test_proved for mut-2, cycle 3:mut-2 is parked!
      { ts: '2024-01-01T00:00:03.000Z', runId: 'run1', cycle: 3, type: 'mutant_parked', data: { mutantId: 'mut-2' } },
      { ts: '2024-01-01T00:00:04.000Z', runId: 'run1', cycle: 9, type: 'test_proved', data: { mutantId: 'mut-2', file: 'f2.ts', description: 'd', testPath: 't.ts' } },
      { ts: '2024-01-01T00:00:05.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = { version: 1, files: {}, patterns: [] };
    const report = morningReport(events, memory);
    // mut-1 cycle 3, mut-1 cycle 9, mut-2 cycle 3 -> total 3 parked pairs
    expect(report).toContain('Killed: 0, Survived: 0, Parked: 3');
  });

  it('counts mutant parked in cycle 3 and proved in cycle 3 as 0 parked for that cycle', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      { ts: '2024-01-01T00:00:01.000Z', runId: 'run1', cycle: 3, type: 'mutant_parked', data: { mutantId: 'mut-3' } },
      { ts: '2024-01-01T00:00:02.000Z', runId: 'run1', cycle: 3, type: 'test_proved', data: { mutantId: 'mut-3', file: 'f3.ts', description: 'd', testPath: 't.ts' } },
      { ts: '2024-01-01T00:00:05.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = { version: 1, files: {}, patterns: [] };
    const report = morningReport(events, memory);
    expect(report).toContain('Killed: 0, Survived: 0, Parked: 0');
  });

  it('uses last event with spentUsd and ignores zero spend', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      { ts: '2024-01-01T00:00:01.000Z', runId: 'run1', cycle: 1, type: 'gate_status', data: { spentUsd: 0 } },
      { ts: '2024-01-01T00:00:02.000Z', runId: 'run1', cycle: 1, type: 'budget_stop', data: { spentUsd: 5.5 } },
      { ts: '2024-01-01T00:00:03.000Z', runId: 'run1', cycle: 1, type: 'time_stop', data: { spentUsd: 10.25 } },
      { ts: '2024-01-01T00:00:04.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = { version: 1, files: {}, patterns: [] };
    const report = morningReport(events, memory);
    expect(report).toContain('Total spend: $10.2500');
  });

  it('escapes pipe and line breaks in table cells', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      {
        ts: '2024-01-01T00:00:01.000Z',
        runId: 'run1',
        cycle: 1,
        type: 'test_proved',
        data: {
          mutantId: 1,
          file: 'src/foo|bar.ts\nsub',
          description: 'bug | desc\nline2',
          testPath: 'test/foo|bar.test.ts',
        },
      },
      { ts: '2024-01-01T00:00:05.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = {
      version: 1,
      files: {
        'src/table|file.ts\nsub': { planted: 5, killed: 1, survived: 4, proved: 0, parked: 0 },
      },
      patterns: [],
    };
    const report = morningReport(events, memory);
    expect(report).toContain('src/foo\\|bar.ts sub');
    expect(report).toContain('bug \\| desc line2');
    expect(report).toContain('test/foo\\|bar.test.ts');
    expect(report).toContain('src/table\\|file.ts sub');
  });
});
