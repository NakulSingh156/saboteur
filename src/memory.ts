export interface FileStats {
  planted: number;
  killed: number;
  survived: number;
  proved: number;
  parked: number;
}

export interface Memory {
  version: 1;
  files: Record<string, FileStats>;
  patterns: {
    description: string;
    file: string;
    outcome: 'killed' | 'survived' | 'proved' | 'parked';
    at: string;
  }[];
}

import { promises as fs } from 'node:fs';

export class MemoryStore {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  async load(): Promise<Memory> {
    try {
      const content = await fs.readFile(this.file, 'utf8');
      return JSON.parse(content) as Memory;
    } catch (e: any) {
      if (e.code === 'ENOENT') {
        return { version: 1, files: {}, patterns: [] };
      }
      throw e;
    }
  }

  async save(m: Memory): Promise<void> {
    m.patterns = m.patterns.slice(-200);
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(m, null, 2));
    await fs.rename(tmp, this.file);
  }
}

export function recordOutcome(
  m: Memory,
  file: string,
  description: string,
  outcome: 'killed' | 'survived' | 'proved' | 'parked',
  at: string
): Memory {
  const newMemory = JSON.parse(JSON.stringify(m)); // deep copy
  const stats = newMemory.files[file] || { planted: 0, killed: 0, survived: 0, proved: 0, parked: 0 };
  
  if (outcome === 'killed') stats.killed++;
  else if (outcome === 'survived') stats.survived++;
  else if (outcome === 'proved') stats.proved++;
  else if (outcome === 'parked') stats.parked++;
  
  newMemory.files[file] = stats;
  newMemory.patterns.push({ description, file, outcome, at });
  return newMemory;
}

export function survivalRate(s: FileStats): number {
  return s.planted > 0 ? s.survived / s.planted : 0;
}

export function recentPatterns(m: Memory, outcome: string, n: number): string[] {
  return m.patterns
    .filter((p) => p.outcome === outcome)
    .slice(-n)
    .map((p) => p.description);
}
