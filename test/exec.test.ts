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
      timeoutMs: 3000,
    });
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
    // Wait longer than the timeout to ensure no ESRCH error is thrown
    await new Promise((r) => setTimeout(r, 3200));
  }, 15000);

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

  it.skipIf(process.platform === 'win32')('should resolve with non-zero code when process kills itself with SIGKILL', async () => {
    const result = await realExec('node', ['-e', 'process.kill(process.pid, "SIGKILL")'], { cwd: process.cwd() });
    expect(result.code).toBe(137);
  });

  it('should return a non-zero code for a timed-out process', async () => {
    const result = await realExec('node', ['-e', 'setTimeout(() => {}, 2000)'], {
      cwd: process.cwd(),
      timeoutMs: 50,
    });
    expect(result.timedOut).toBe(true);
    expect(result.code).not.toBe(0);
  });

  it('should finish when a command reads stdin with no input given', async () => {
    const result = await realExec('node', ['-e', 'process.stdin.resume()'], {
      cwd: process.cwd(),
      timeoutMs: 10000,
    });
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it('should not throw when large input is sent to a command that exits immediately', async () => {
    const largeInput = 'a'.repeat(1024 * 1024);
    const result = await realExec('node', ['-e', 'process.exit(0)'], {
      cwd: process.cwd(),
      input: largeInput,
    });
    expect(result.code).toBe(0);
  });
});
