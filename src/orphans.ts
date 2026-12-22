import { Exec } from './exec.js';

/**
 * Tirion calls still working in the crew's worktrees, read from `ps` output
 * ("pgid args" per line). Matched by the -C folder, so other Tirion sessions
 * on the machine are never touched.
 */
export function findOrphans(psOutput: string, worktreeRoot: string): number[] {
  return psOutput
    .split('\n')
    .filter((line) => line.includes('--format result-json') && line.includes(` -C ${worktreeRoot}/`))
    .map((line) => Number.parseInt(line, 10))
    .filter((pgid) => pgid > 1);
}

/**
 * After a hard crash (kill -9, closed terminal) the running Tirion call lives
 * on and keeps writing into the worktree the restarted crew is about to use.
 * Stops those calls and returns how many there were.
 */
export async function stopOrphans(
  exec: Exec,
  worktreeRoot: string,
  kill: (pid: number, signal: NodeJS.Signals) => void = process.kill,
  graceMs = 5000
): Promise<number> {
  const find = async () => {
    const res = await exec('ps', ['-axo', 'pgid=,args='], { cwd: '/', timeoutMs: 10_000 });
    return res.code === 0 ? findOrphans(res.stdout, worktreeRoot) : [];
  };
  const signalAll = (pgids: number[], signal: NodeJS.Signals) => {
    for (const pgid of pgids) {
      try {
        kill(-pgid, signal);
      } catch {
        // already gone
      }
    }
  };

  const orphans = await find();
  if (orphans.length === 0) return 0;
  signalAll(orphans, 'SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, graceMs));
  signalAll(await find(), 'SIGKILL');
  return orphans.length;
}
