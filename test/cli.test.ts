import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseCommand, listSrcFiles, main } from '../src/cli.js';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import process from 'node:process';

const originalArgv = process.argv;
const originalConsoleLog = console.log;

function resetArgv(argv: string[]) {
  Object.defineProperty(process, 'argv', {
    value: ['node', 'cli.ts', ...argv],
    writable: true,
    configurable: true,
  });
}

describe('parseCommand', () => {
  it('parses night command', () => {
    const result = parseCommand(['night']);
    expect(result).toEqual({ cmd: 'night' });
  });

  it('parses report command without runId', () => {
    const result = parseCommand(['report']);
    expect(result).toEqual({ cmd: 'report', runId: undefined });
  });

  it('parses report command with runId', () => {
    const result = parseCommand(['report', '2024-01-15T10-30-00Z']);
    expect(result).toEqual({ cmd: 'report', runId: '2024-01-15T10-30-00Z' });
  });

  it('parses status command', () => {
    const result = parseCommand(['status']);
    expect(result).toEqual({ cmd: 'status' });
  });

  it('throws on unknown command', () => {
    expect(() => parseCommand(['unknown'])).toThrow('Unknown command: unknown');
  });

  it('throws on night with extra args', () => {
    expect(() => parseCommand(['night', 'extra'])).toThrow('night command does not accept arguments');
  });

  it('throws on report with too many args', () => {
    expect(() => parseCommand(['report', 'a', 'b'])).toThrow('report command accepts at most one argument');
  });

  it('throws on status with extra args', () => {
    expect(() => parseCommand(['status', 'extra'])).toThrow('status command does not accept arguments');
  });

  it('throws on empty argv', () => {
    expect(() => parseCommand([])).toThrow('No command provided');
  });
});

describe('listSrcFiles', () => {
  let tempDir: string;
  let srcDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'cli-test-'));
    srcDir = join(tempDir, 'src');
    await mkdir(srcDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('returns empty map for non-existent src directory', async () => {
    const result = await listSrcFiles(tempDir, 'nonexistent');
    expect(result.size).toBe(0);
  });

  it('finds .ts files and counts lines', async () => {
    await writeFile(join(srcDir, 'a.ts'), 'line1\nline2\nline3\n');
    await writeFile(join(srcDir, 'b.ts'), 'only one line\n');

    const result = await listSrcFiles(tempDir, 'src');
    expect(result.size).toBe(2);
    expect(result.get('src/a.ts')).toBe(4); // 3 lines + empty last line
    expect(result.get('src/b.ts')).toBe(2); // 1 line + empty last line
  });

  it('excludes .d.ts files', async () => {
    await writeFile(join(srcDir, 'main.ts'), 'export const x = 1;\n');
    await writeFile(join(srcDir, 'types.d.ts'), 'export type T = string;\n');

    const result = await listSrcFiles(tempDir, 'src');
    expect(result.size).toBe(1);
    expect(result.has('src/main.ts')).toBe(true);
    expect(result.has('src/types.d.ts')).toBe(false);
  });

  it('recurses into subdirectories', async () => {
    await mkdir(join(srcDir, 'sub'), { recursive: true });
    await writeFile(join(srcDir, 'root.ts'), 'root\n');
    await writeFile(join(srcDir, 'sub', 'nested.ts'), 'nested\nline2\n');

    const result = await listSrcFiles(tempDir, 'src');
    expect(result.size).toBe(2);
    expect(result.has('src/root.ts')).toBe(true);
    expect(result.has('src/sub/nested.ts')).toBe(true);
  });

  it('returns relative paths from root', async () => {
    await writeFile(join(srcDir, 'file.ts'), 'content\n');

    const result = await listSrcFiles(tempDir, 'src');
    for (const key of result.keys()) {
      expect(key).not.toContain(tempDir);
      expect(key).toMatch(/^src\//);
    }
  });
});

describe('main function', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit'); });
    resetArgv([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(process, 'argv', { value: originalArgv, writable: true, configurable: true });
  });

  it('runs status command with empty state dir', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'cli-test-status-'));
    const originalEnv = { ...process.env };
    process.env.STATE_DIR = join(tempDir, 'state');
    process.env.RUNS_DIR = join(tempDir, 'runs');
    process.env.TARGET_REPO = tempDir;
    try {
      resetArgv(['status']);
      await main();
      expect(console.log).toHaveBeenCalledWith('no run yet');
    } finally {
      process.env = originalEnv;
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('runs report command without runId exits with error', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'cli-test-report-'));
    const originalEnv = { ...process.env };
    process.env.STATE_DIR = join(tempDir, 'state');
    process.env.RUNS_DIR = join(tempDir, 'runs');
    process.env.TARGET_REPO = tempDir;
    try {
      resetArgv(['report']);
      await expect(main()).rejects.toThrow('process.exit');
      expect(console.error).toHaveBeenCalledWith('No runId provided and no checkpoint found');
    } finally {
      process.env = originalEnv;
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});