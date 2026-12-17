import { describe, it, expect } from 'vitest';
import { CheckpointStore, freshCheckpoint } from '../src/checkpoint.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';

describe('CheckpointStore', () => {
  it('should load and save', async () => {
    const tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'checkpoint-test-'));
    const file = join(tmpDir, 'checkpoint.json');
    const store = new CheckpointStore(file);
    const cp = freshCheckpoint('run-1', new Date());
    await store.save(cp);
    const loaded = await store.load();
    expect(loaded?.runId).toBe('run-1');
  });

  it('should return undefined if missing', async () => {
    const store = new CheckpointStore('non-existent.json');
    expect(await store.load()).toBeUndefined();
  });
});
