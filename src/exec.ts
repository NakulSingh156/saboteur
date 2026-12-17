import { spawn } from 'node:child_process';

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

    if (opts.timeoutMs) {
      setTimeout(() => {
        timedOut = true;
        if (child.pid) process.kill(-child.pid, 'SIGTERM');
        setTimeout(() => {
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
        }, 5000);
      }, opts.timeoutMs);
    }

    if (opts.input) {
      child.stdin?.write(opts.input);
      child.stdin?.end();
    }

    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (stderr += data));

    child.on('close', (code) => {
      resolve({
        code: code ?? 0,
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - start,
      });
    });
  });
};
