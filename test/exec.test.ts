import { describe, it, expect } from 'vitest';
import { realExec } from '../src/exec.js';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

describe('realExec', () => {
  it('should run a simple command', async () => {
    const result = await realExec('node', ['-e', 'console.log("hello")'], { cwd: process.cwd() });
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe('hello');
  });

  it('should handle timeout', async () => {
    const result = await realExec('node', ['-e', 'setTimeout(() => {}, 1000)'], {
      cwd: process.cwd(),
      timeoutMs: 100,
    });
    expect(result.timedOut).toBe(true);
  });
});
