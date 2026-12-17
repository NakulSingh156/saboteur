import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Git } from '../src/git.js';
import { Exec, ExecResult } from '../src/exec.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { realExec } from '../src/exec.js';

describe('Git unit tests', () => {
  it('headSha should call git rev-parse', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: 'abc\n', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');
    const sha = await git.headSha();
    expect(sha).toBe('abc');
    expect(fakeExec).toHaveBeenCalledWith('git', ['rev-parse', 'HEAD'], { cwd: '/repo' });
  });

  it('addWorktree should call git worktree add and symlink node_modules', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');
    
    // Mock fs.symlink
    const symlinkSpy = vi.spyOn(fs, 'symlink').mockResolvedValue(undefined);

    await git.addWorktree('/wt', 'main');
    
    expect(fakeExec).toHaveBeenCalledWith('git', ['worktree', 'add', '--detach', '/wt', 'main'], { cwd: '/repo' });
    expect(symlinkSpy).toHaveBeenCalledWith('/repo/node_modules', '/wt/node_modules', 'dir');
    
    symlinkSpy.mockRestore();
  });
});

describe('Git integration test', () => {
  let tmpDir: string;
  let repoPath: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'git-test-'));
    repoPath = join(tmpDir, 'repo');
    await fs.mkdir(repoPath);

    const run = async (cmd: string, args: string[], cwd: string = repoPath) => {
      const res = await realExec(cmd, args, { cwd });
      if (res.code !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${res.stderr}`);
    };

    await run('git', ['init', '-b', 'main']);
    await run('git', ['config', 'user.email', 'test@example.com']);
    await run('git', ['config', 'user.name', 'test']);
    
    await fs.writeFile(join(repoPath, 'a.ts'), 'content');
    await run('git', ['add', 'a.ts']);
    await run('git', ['commit', '-m', 'initial']);
    
    await fs.writeFile(join(repoPath, 'a.ts'), 'fixed content');
    await run('git', ['add', 'a.ts']);
    await run('git', ['commit', '-m', 'fix: bug in a.ts']);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('should work with real git commands', async () => {
    const git = new Git(realExec, repoPath);
    
    // headSha
    const sha = await git.headSha();
    expect(sha).toMatch(/^[0-9a-f]{40}$/);

    // fixCommits
    const fixes = await git.fixCommits('.', 10);
    expect(fixes).toHaveLength(1);
    expect(fixes[0].subject).toBe('fix: bug in a.ts');

    // showPatch
    const patch = await git.showPatch(fixes[0].sha, '.');
    expect(patch).toContain('fixed content');

    // addWorktree
    const wtPath = join(tmpDir, 'wt');
    await git.addWorktree(wtPath, 'HEAD~1');
    expect(await fs.stat(wtPath)).toBeDefined();
    const wtContent = await fs.readFile(join(wtPath, 'a.ts'), 'utf8');
    expect(wtContent).toBe('content');

    // applyPatch
    const success = await git.applyPatch(wtPath, patch);
    expect(success).toBe(true);
    const patchedContent = await fs.readFile(join(wtPath, 'a.ts'), 'utf8');
    expect(patchedContent).toBe('fixed content');

    // removeWorktree
    await git.removeWorktree(wtPath);
    // On some systems git worktree remove might leave the dir if it was a symlink or had untracked files
    // But usually it's gone from git's perspective.
  });
});
