import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Git } from '../src/git.js';
import { Exec } from '../src/exec.js';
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

  it('addWorktree should ignore EEXIST error on symlink', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');
    
    const eexistError = new Error('EEXIST') as NodeJS.ErrnoException;
    eexistError.code = 'EEXIST';
    const symlinkSpy = vi.spyOn(fs, 'symlink').mockRejectedValue(eexistError);

    await git.addWorktree('/wt', 'main');
    
    expect(symlinkSpy).toHaveBeenCalled();
    symlinkSpy.mockRestore();
  });

  it('addWorktree should throw on other symlink errors', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');
    
    const otherError = new Error('EPERM') as NodeJS.ErrnoException;
    otherError.code = 'EPERM';
    const symlinkSpy = vi.spyOn(fs, 'symlink').mockRejectedValue(otherError);

    await expect(git.addWorktree('/wt', 'main')).rejects.toThrow();
    symlinkSpy.mockRestore();
  });

  it('removes worktree directory and prunes when removeWorktree is called', async () => {
    const tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'saboteur-test-'));
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as any, '/repo');

    await git.removeWorktree(tmpDir);

    expect(fakeExec).toHaveBeenCalledWith('git', ['worktree', 'remove', '--force', tmpDir], { cwd: '/repo' });
    expect(fakeExec).toHaveBeenCalledWith('git', ['worktree', 'prune'], { cwd: '/repo' });
    let exists = true;
    try {
      await fs.access(tmpDir);
    } catch {
      exists = false;
    }
    expect(exists).toBe(false);
  });

  it('diff should call git diff with paths', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: 'diff content', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const diff = await git.diff('/cwd', ['file1.ts', 'file2.ts']);

    expect(diff).toBe('diff content');
    expect(fakeExec).toHaveBeenCalledWith('git', ['diff', 'file1.ts', 'file2.ts'], { cwd: '/cwd' });
  });

  it('diff should throw on failure', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'error', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    await expect(git.diff('/cwd')).rejects.toThrow('git diff failed');
  });

  it('resetHard should call git checkout and git clean', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    await git.resetHard('/cwd');

    expect(fakeExec).toHaveBeenCalledWith('git', ['checkout', '--', '.'], { cwd: '/cwd' });
    expect(fakeExec).toHaveBeenCalledWith('git', ['clean', '-fd'], { cwd: '/cwd' });
  });

  it('applyPatch should return true on success', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const result = await git.applyPatch('/cwd', 'patch content');

    expect(result).toBe(true);
    expect(fakeExec).toHaveBeenCalledWith('git', ['apply'], { cwd: '/cwd', input: 'patch content' });
  });

  it('applyPatch should return false on failure', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'patch failed', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const result = await git.applyPatch('/cwd', 'patch content');

    expect(result).toBe(false);
  });

  it('applyPatch should pass -R for reverse', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    await git.applyPatch('/cwd', 'patch content', true);

    expect(fakeExec).toHaveBeenCalledWith('git', ['apply', '-R'], { cwd: '/cwd', input: 'patch content' });
  });

  it('canApplyPatch should return true on success and check with git apply --check', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const result = await git.canApplyPatch('/cwd', 'patch content');

    expect(result).toBe(true);
    const [cmd, args, opts] = fakeExec.mock.calls[0];
    expect(cmd).toBe('git');
    expect(args).toContain('apply');
    expect(args).toContain('--check');
    expect(args).not.toContain('-R');
    expect(opts).toMatchObject({ cwd: '/cwd', input: 'patch content' });
  });

  it('canApplyPatch should return false on failure', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'does not apply', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const result = await git.canApplyPatch('/cwd', 'patch content');

    expect(result).toBe(false);
  });

  it('canApplyPatch should pass -R and check in reverse', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const result = await git.canApplyPatch('/cwd', 'patch content', true);

    expect(result).toBe(true);
    const [cmd, args, opts] = fakeExec.mock.calls[0];
    expect(cmd).toBe('git');
    expect(args).toContain('apply');
    expect(args).toContain('--check');
    expect(args).toContain('-R');
    expect(opts).toMatchObject({ cwd: '/cwd', input: 'patch content' });
  });

  it('fixCommits should return empty array on failure', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'error', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const result = await git.fixCommits('src', 10);

    expect(result).toEqual([]);
  });

  it('fixCommits should parse commits correctly', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 0, stdout: 'abc123\tfix: first fix\ndef456\tfix: second fix\n', stderr: '', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    const result = await git.fixCommits('src', 10);

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ sha: 'abc123', subject: 'fix: first fix' });
    expect(result[1]).toEqual({ sha: 'def456', subject: 'fix: second fix' });
  });

  it('showPatch should throw on failure', async () => {
    const fakeExec = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'show failed', timedOut: false, durationMs: 0 });
    const git = new Git(fakeExec as unknown as Exec, '/repo');

    await expect(git.showPatch('abc123', 'src')).rejects.toThrow('git show failed');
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

  it('dirtyPaths should return untracked and modified files', async () => {
    const git = new Git(realExec, repoPath);
    
    // Initially clean
    const clean = await git.dirtyPaths();
    expect(clean).toEqual([]);

    // Add an untracked file
    await fs.writeFile(join(repoPath, 'newfile.ts'), 'new content');
    const withUntracked = await git.dirtyPaths();
    expect(withUntracked).toContain('newfile.ts');

    // Modify an existing file
    await fs.writeFile(join(repoPath, 'a.ts'), 'modified content');
    const withModified = await git.dirtyPaths();
    expect(withModified).toContain('a.ts');
    expect(withModified).toContain('newfile.ts');
  });

  it('canApplyPatch checks reversibility without changing files', async () => {
    const git = new Git(realExec, repoPath);
    const fixes = await git.fixCommits('.', 10);
    expect(fixes).toHaveLength(1);
    const patch = await git.showPatch(fixes[0].sha, '.');

    // The working tree is at 'fixed content': the forward patch is already
    // applied (fails), the reverse one un-applies cleanly (succeeds) -- and
    // neither changes any file.
    expect(await git.canApplyPatch(repoPath, patch)).toBe(false);
    expect(await git.canApplyPatch(repoPath, patch, true)).toBe(true);
    expect(await fs.readFile(join(repoPath, 'a.ts'), 'utf8')).toBe('fixed content');

    // A patch that matches nothing in the working tree fails to reverse-apply.
    const stalePatch = '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-no-such-line\n+whatever\n';
    expect(await git.canApplyPatch(repoPath, stalePatch, true)).toBe(false);
    expect(await fs.readFile(join(repoPath, 'a.ts'), 'utf8')).toBe('fixed content');
  });
});

describe('work an agent committed or staged (real git)', () => {
  let dir: string;
  let wt: string;
  let git: Git;
  const run = async (cwd: string, ...args: string[]) => {
    const res = await realExec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd });
    expect(res.code).toBe(0);
    return res.stdout;
  };

  beforeEach(async () => {
    dir = await fs.mkdtemp(join(os.tmpdir(), 'saboteur-commit-'));
    const repo = join(dir, 'repo');
    wt = join(dir, 'wt');
    await fs.mkdir(repo);
    await run(repo, 'init', '-q', '-b', 'main');
    await fs.writeFile(join(repo, 'a.ts'), 'old\n');
    await fs.writeFile(join(repo, '.gitignore'), 'node_modules\n');
    await run(repo, 'add', '.');
    await run(repo, 'commit', '-qm', 'base');
    git = new Git(realExec, repo);
    await git.addWorktree(wt, 'main');
    await fs.writeFile(join(wt, 'a.ts'), 'new\n');
    await fs.writeFile(join(wt, 'committed.ts'), 'x\n');
    await run(wt, 'add', '.');
    await run(wt, 'commit', '-qm', 'the agent was not asked to commit');
    await fs.writeFile(join(wt, 'staged.ts'), 'y\n');
    await run(wt, 'add', 'staged.ts');
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('uncommit shows it as plain changes and keeps the files', async () => {
    expect(await git.diff(wt)).toBe('');
    await git.uncommit(wt);
    expect(await git.diff(wt)).toContain('+new');
    expect((await run(wt, 'status', '--porcelain')).split('\n').filter((l) => l.startsWith('??'))).toEqual(['?? committed.ts', '?? staged.ts']);
  });

  it('resetHard removes it completely', async () => {
    await git.resetHard(wt);
    expect(await run(wt, 'status', '--porcelain')).toBe('');
    expect(await run(wt, 'log', '--format=%s')).toBe('base\n');
    expect(await fs.readFile(join(wt, 'a.ts'), 'utf8')).toBe('old\n');
  });
});
