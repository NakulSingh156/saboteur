import { describe, it, expect, vi } from 'vitest';
import { findOrphans, stopOrphans } from '../src/orphans.js';
import { Exec } from '../src/exec.js';

const root = '/state/wt';
const call = (pgid: number, cwd: string) => `  ${pgid} tirion --prompt fix it --format result-json --access workspace -C ${cwd}`;

describe('findOrphans', () => {
  it('finds only Tirion calls working in our worktrees', () => {
    const ps = [
      call(101, '/state/wt/main'),
      call(102, '/state/wt/mutant'),
      call(103, '/state/wt-other/main'),
      call(104, '/home/me/project'),
      '  105 vim /state/wt/main/notes',
      '    1 /sbin/init',
      '',
    ].join('\n');
    expect(findOrphans(ps, root)).toEqual([101, 102]);
  });
});

describe('stopOrphans', () => {
  const execWith = (...outputs: string[]) => {
    const exec = vi.fn();
    for (const stdout of outputs) exec.mockResolvedValueOnce({ code: 0, stdout, stderr: '', timedOut: false, durationMs: 0 });
    return exec as unknown as Exec;
  };

  it('does nothing when there are none', async () => {
    const kill = vi.fn();
    expect(await stopOrphans(execWith(''), root, kill, 0)).toBe(0);
    expect(kill).not.toHaveBeenCalled();
  });

  it('asks the whole process group to stop, then kills only what is left', async () => {
    const kill = vi.fn();
    const both = [call(101, '/state/wt/main'), call(102, '/state/wt/mutant')].join('\n');
    expect(await stopOrphans(execWith(both, call(102, '/state/wt/mutant')), root, kill, 0)).toBe(2);
    expect(kill.mock.calls).toEqual([[-101, 'SIGTERM'], [-102, 'SIGTERM'], [-102, 'SIGKILL']]);
  });

  it('survives a process that is already gone, and a failing ps', async () => {
    const kill = vi.fn(() => { throw new Error('ESRCH'); });
    expect(await stopOrphans(execWith(call(101, '/state/wt/main'), ''), root, kill, 0)).toBe(1);
    const noPs = vi.fn().mockResolvedValue({ code: 127, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) as unknown as Exec;
    expect(await stopOrphans(noPs, root, kill, 0)).toBe(0);
  });
});
