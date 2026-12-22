import { promises as fs } from 'node:fs';
import { join } from 'node:path';

export type EventType =
  | 'run_started'
  | 'run_resumed'
  | 'run_stopped'
  | 'models_cooling'
  | 'cycle_started'
  | 'target_chosen'
  | 'mutant_planted'
  | 'mutant_rejected'
  | 'mutant_killed'
  | 'mutant_survived'
  | 'hunter_attempt'
  | 'test_proved'
  | 'test_failed_proof'
  | 'mutant_parked'
  | 'pr_opened'
  | 'budget_stop'
  | 'time_stop'
  | 'cycle_error'
  | 'run_finished'
  | 'gate_status'
  | 'backoff'
  | 'sandbox_escape'
  | 'model_attempt';

export interface RunEvent {
  ts: string;
  runId: string;
  cycle: number;
  type: EventType;
  data: Record<string, unknown>;
}

export class RunLog {
  readonly dir: string;
  private readonly secrets: string[];
  private readonly clock: () => Date;
  /** Cycle of the last event; the model runner logs its own events under it. */
  lastCycle = 0;

  constructor(runsDir: string, runId: string, clock: () => Date = () => new Date(), secrets: string[] = ['TOKEN', 'KEY', 'SECRET']) {
    this.dir = join(runsDir, runId);
    this.clock = clock;
    this.secrets = secrets;
  }

  private redact(obj: Record<string, unknown>): Record<string, unknown> {
    const redacted: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (this.secrets.some((s) => key.toUpperCase().endsWith(s))) {
        redacted[key] = '***REDACTED***';
      } else {
        redacted[key] = value;
      }
    }
    return redacted;
  }

  async append(cycle: number, type: EventType, data: Record<string, unknown> = {}): Promise<RunEvent> {
    this.lastCycle = cycle;
    const event: RunEvent = {
      ts: this.clock().toISOString(),
      runId: this.dir.split('/').pop()!,
      cycle,
      type,
      data: this.redact(data),
    };
    await fs.mkdir(this.dir, { recursive: true });
    await fs.appendFile(join(this.dir, 'events.jsonl'), JSON.stringify(event) + '\n');
    process.stdout.write(`[${event.ts}] ${cycle} ${type}\n`);
    return event;
  }

  async readAll(): Promise<RunEvent[]> {
    try {
      const content = await fs.readFile(join(this.dir, 'events.jsonl'), 'utf8');
      const lines = content.split('\n');
      const events: RunEvent[] = [];
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line));
        } catch {
          // Tolerate torn last line
        }
      }
      return events;
    } catch {
      return [];
    }
  }
}

export function newRunId(clock: () => Date = () => new Date()): string {
  return clock().toISOString().replace(/:/g, '-');
}

/**
 * True for ids in the newRunId timestamp format, e.g. 2026-12-17T21-32-14.451Z,
 * or the older second-precision form 2026-12-17T21-30-00Z. Rejects anything
 * else, including path-traversal characters.
 */
export function isValidRunId(runId: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(\.\d{3})?Z$/.test(runId);
}
