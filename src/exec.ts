import { spawn } from 'node:child_process';
import os from 'node:os';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface ExecOptions {
  cwd: string;
  timeoutMs?: number;
  env?: Record<string, string>;
  input?: string;
}

export type Exec = (cmd: string, args: string[], opts: ExecOptions) => Promise<ExecResult>;

function killProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
  }
}

export const realExec: Exec = async (cmd, args, opts) => {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      detached: true,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let sigkillTimer: ReturnType<typeof setTimeout> | undefined;

    const clearTimers = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (sigkillTimer) clearTimeout(sigkillTimer);
    };

    if (opts.timeoutMs) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        if (child.pid) killProcessGroup(child.pid, 'SIGTERM');
        sigkillTimer = setTimeout(() => {
          if (child.pid) killProcessGroup(child.pid, 'SIGKILL');
        }, 5000);
      }, opts.timeoutMs);
    }

    if (child.stdin) {
      child.stdin.on('error', () => {
        // ignore EPIPE or other stdin write errors
      });
      child.stdin.end(opts.input);
    }

    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (stderr += data));

    child.on('close', (code, signal) => {
      clearTimers();
      let finalCode = code;
      if (finalCode === null) {
        if (signal && os.constants.signals[signal] !== undefined) {
          finalCode = 128 + os.constants.signals[signal];
        } else {
          finalCode = 1;
        }
      }
      resolve({
        code: finalCode,
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - start,
      });
    });

    child.on('error', (err) => {
      clearTimers();
      resolve({
        code: 127,
        stdout,
        stderr: err.message,
        timedOut: false,
        durationMs: Date.now() - start,
      });
    });
  });
};
