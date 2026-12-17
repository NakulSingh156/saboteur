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
    expect(report).toContain('1 silent ways');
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

  it('includes total spend from gate_status', () => {
    const events: RunEvent[] = [
      { ts: '2024-01-01T00:00:00.000Z', runId: 'run1', cycle: 1, type: 'run_started', data: {} },
      { ts: '2024-01-01T00:00:01.000Z', runId: 'run1', cycle: 1, type: 'gate_status', data: { spentUsd: 12.34 } },
      { ts: '2024-01-01T00:00:02.000Z', runId: 'run1', cycle: 1, type: 'run_finished', data: {} },
    ];
    const memory: Memory = { version: 1, files: {}, patterns: [] };
    const report = morningReport(events, memory);
    expect(report).toContain('Total spend: $12.3400');
  });
});
