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

  it('should clear timeout timers when command finishes early', async () => {
    const result = await realExec('node', ['-e', 'console.log("fast")'], {
      cwd: process.cwd(),
      timeoutMs: 200,
    });
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
    // Wait longer than the timeout to ensure no ESRCH error is thrown
    await new Promise((r) => setTimeout(r, 400));
  });

  it('should kill process when it exceeds timeout', async () => {
    const result = await realExec('node', ['-e', 'setTimeout(() => {}, 1000)'], {
      cwd: process.cwd(),
      timeoutMs: 50,
    });
    expect(result.timedOut).toBe(true);
  });

  it('should resolve with code 127 for missing binary', async () => {
    const result = await realExec('nonexistent-binary-' + Date.now(), [], {
      cwd: process.cwd(),
    });
    expect(result.code).toBe(127);
    expect(result.timedOut).toBe(false);
  });
});
