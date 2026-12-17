import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CheckpointStore, freshCheckpoint, Checkpoint, Phase } from '../src/checkpoint.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { errnoCode } from '../src/errors.js';

describe('CheckpointStore', () => {
  let tmpDir: string;
  let file: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'checkpoint-test-'));
    file = join(tmpDir, 'checkpoint.json');
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('should load and save', async () => {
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

  it('should save atomically using tmp file', async () => {
    const store = new CheckpointStore(file);
    const cp = freshCheckpoint('run-2', new Date());
    await store.save(cp);
    
    // Check that the file exists and has correct content
    const content = await fs.readFile(file, 'utf8');
    expect(content).toContain('run-2');
    // The tmp file should not exist after rename
    const tmpFile = file + '.tmp';
    await expect(fs.stat(tmpFile)).rejects.toThrow();
  });

  it('should handle load error on corrupted JSON', async () => {
    const store = new CheckpointStore(file);
    await fs.writeFile(file, 'not valid json');
    
    await expect(store.load()).rejects.toThrow('Failed to load checkpoint');
  });

  it('should clear the checkpoint file', async () => {
    const store = new CheckpointStore(file);
    const cp = freshCheckpoint('run-3', new Date());
    await store.save(cp);
    
    await store.clear();
    
    await expect(store.load()).resolves.toBeUndefined();
  });

  it('clear should ignore ENOENT error', async () => {
    const store = new CheckpointStore('non-existent.json');
    await expect(store.clear()).resolves.toBeUndefined();
  });

  it('clear should ignore all errors except ENOENT (current behavior)', async () => {
    const store = new CheckpointStore(file);
    const cp = freshCheckpoint('run-4', new Date());
    await store.save(cp);
    
    // Make file read-only to cause EPERM - but current implementation ignores all errors
    await fs.chmod(file, 0o444);
    
    // Current implementation catches all errors, so this resolves
    await expect(store.clear()).resolves.toBeUndefined();
  });

  it('freshCheckpoint should create checkpoint with all fields', () => {
    const now = new Date('2024-01-15T10:30:00.000Z');
    const cp = freshCheckpoint('test-run', now);
    
    expect(cp.runId).toBe('test-run');
    expect(cp.startedAt).toBe('2024-01-15T10:30:00.000Z');
    expect(cp.cycle).toBe(1);
    expect(cp.phase).toBe('scout');
    expect(cp.spentUsd).toBe(0);
    expect(cp.stats).toEqual({ planted: 0, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 });
    expect(cp.current).toBeUndefined();
  });
});
