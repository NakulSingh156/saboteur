import { promises as fs } from 'node:fs';
import { errnoCode } from './errors.js';

export type Phase = 'scout' | 'sabotage' | 'referee' | 'hunt' | 'prove' | 'publish' | 'done';

export interface Checkpoint {
  runId: string;
  startedAt: string;
  cycle: number;
  phase: Phase;
  spentUsd: number;
  current?: {
    mutantId: string;
    file: string;
    kind: 'synthetic' | 'resurrection';
    diff?: string;
    description?: string;
    testPath?: string;
    testCode?: string;
    attempts: number;
    commit?: string;
  };
  stats: {
    planted: number;
    killed: number;
    survived: number;
    proved: number;
    parked: number;
    prs: number;
  };
}

export class CheckpointStore {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  async load(): Promise<Checkpoint | undefined> {
    try {
      const content = await fs.readFile(this.file, 'utf8');
      return JSON.parse(content) as Checkpoint;
    } catch (e: unknown) {
      if (errnoCode(e) === 'ENOENT') return undefined;
      throw new Error(`Failed to load checkpoint from ${this.file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async save(cp: Checkpoint): Promise<void> {
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(cp, null, 2));
    await fs.rename(tmp, this.file);
  }

  async clear(): Promise<void> {
    try {
      await fs.unlink(this.file);
    } catch (e: unknown) {
      if (errnoCode(e) !== 'ENOENT') throw e;
    }
  }
}

export function freshCheckpoint(runId: string, now: Date): Checkpoint {
  return {
    runId,
    startedAt: now.toISOString(),
    cycle: 1,
    phase: 'scout',
    spentUsd: 0,
    stats: { planted: 0, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 },
  };
}
