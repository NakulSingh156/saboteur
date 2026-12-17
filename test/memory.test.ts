import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { recordOutcome, survivalRate, Memory, MemoryStore } from '../src/memory.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';

describe('Memory', () => {
  describe('recordOutcome', () => {
    it('should record outcome', () => {
      const memory: Memory = { version: 1 as const, files: {}, patterns: [] };
      const updated = recordOutcome(memory, 'src/exec.ts', 'bug', 'killed', '2025-01-01');
      expect(updated.files['src/exec.ts'].killed).toBe(1);
    });

    it('should increment planted and survivalRate should be 0.5 after one killed and one survived', () => {
      let memory: Memory = { version: 1 as const, files: {}, patterns: [] };
      memory = recordOutcome(memory, 'src/a.ts', 'bug1', 'killed', '2025-01-01');
      memory = recordOutcome(memory, 'src/a.ts', 'bug2', 'survived', '2025-01-01');
      const stats = memory.files['src/a.ts'];
      expect(stats.killed).toBe(1);
      expect(stats.survived).toBe(1);
      expect(stats.planted).toBe(2);
      expect(survivalRate(stats)).toBe(0.5);
    });

    it('proved and parked should only increment their own counter', () => {
      let memory: Memory = { version: 1 as const, files: {}, patterns: [] };
      memory = recordOutcome(memory, 'src/a.ts', 'bug1', 'proved', '2025-01-01');
      memory = recordOutcome(memory, 'src/a.ts', 'bug2', 'parked', '2025-01-01');
      const stats = memory.files['src/a.ts'];
      expect(stats.proved).toBe(1);
      expect(stats.parked).toBe(1);
      expect(stats.planted).toBe(0);
    });
  });

  describe('Store load corrupt JSON', () => {
    let tmpDir: string;

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'saboteur-test-'));
    });

    afterEach(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    it('MemoryStore.load should throw on corrupt JSON', async () => {
      const file = join(tmpDir, 'mem.json');
      await fs.writeFile(file, '{ corrupt }');
      const store = new MemoryStore(file);
      await expect(store.load()).rejects.toThrow(/Failed to load memory/);
    });
  });
});
