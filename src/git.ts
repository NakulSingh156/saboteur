import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { Exec } from './exec.js';
import { errnoCode } from './errors.js';

export class Git {
  // worktree path -> commit it was created at
  private readonly bases = new Map<string, string>();

  constructor(private exec: Exec, private repo: string) {}

  async headSha(ref: string = 'HEAD'): Promise<string> {
    const res = await this.exec('git', ['rev-parse', ref], { cwd: this.repo });
    if (res.code !== 0) throw new Error(`git rev-parse failed: ${res.stderr}`);
    return res.stdout.trim();
  }

  async addWorktree(path: string, ref: string): Promise<void> {
    const res = await this.exec('git', ['worktree', 'add', '--detach', path, ref], { cwd: this.repo });
    if (res.code !== 0) throw new Error(`git worktree add failed: ${res.stderr}`);
    const head = await this.exec('git', ['rev-parse', 'HEAD'], { cwd: path });
    if (head.code === 0) this.bases.set(path, head.stdout.trim());

    // symlink <repo>/node_modules into it
    const target = join(this.repo, 'node_modules');
    const link = join(path, 'node_modules');
    try {
      await fs.symlink(target, link, 'dir');
    } catch (e: unknown) {
      if (errnoCode(e) !== 'EEXIST') throw e;
    }
  }

  async removeWorktree(path: string): Promise<void> {
    await this.exec('git', ['worktree', 'remove', '--force', path], { cwd: this.repo });
    // After a crash git may no longer know the folder; a leftover would block addWorktree.
    await fs.rm(path, { recursive: true, force: true });
    await this.exec('git', ['worktree', 'prune'], { cwd: this.repo });
  }

  async diff(cwd: string, paths: string[] = []): Promise<string> {
    const res = await this.exec('git', ['diff', ...paths], { cwd });
    if (res.code !== 0) throw new Error(`git diff failed: ${res.stderr}`);
    return res.stdout;
  }

  /**
   * Agents sometimes commit or stage their work. Undo that but keep the files,
   * so the work shows up as plain changes against the commit we started from.
   */
  async uncommit(cwd: string): Promise<void> {
    await this.exec('git', ['reset', '--quiet', this.bases.get(cwd) ?? 'HEAD'], { cwd });
  }

  async resetHard(cwd: string): Promise<void> {
    await this.uncommit(cwd);
    await this.exec('git', ['checkout', '--', '.'], { cwd });
    await this.exec('git', ['clean', '-fd'], { cwd });
  }

  async applyPatch(cwd: string, patch: string, reverse: boolean = false): Promise<boolean> {
    const args = ['apply'];
    if (reverse) args.push('-R');
    const res = await this.exec('git', args, { cwd, input: patch });
    return res.code === 0;
  }

  async canApplyPatch(cwd: string, patch: string, reverse: boolean = false): Promise<boolean> {
    const args = ['apply', '--check'];
    if (reverse) args.push('-R');
    const res = await this.exec('git', args, { cwd, input: patch });
    return res.code === 0;
  }

  async fixCommits(srcDir: string, limit: number): Promise<{ sha: string; subject: string }[]> {
    const res = await this.exec(
      'git',
      ['log', `-${limit}`, '--format=%H%x09%s', '-i', '--grep=^fix', '--', srcDir],
      { cwd: this.repo }
    );
    if (res.code !== 0) return [];
    return res.stdout
      .trim()
      .split('\n')
      .filter((l) => l.trim())
      .map((line) => {
        const [sha, subject] = line.split('\t');
        return { sha, subject };
      });
  }

  async showPatch(sha: string, srcDir: string): Promise<string> {
    // git show --format= <sha> -- srcDir (src only, excludes test files)
    const res = await this.exec(
      'git',
      ['show', '--format=', sha, '--', srcDir, ':!**/*.test.*', ':!**/*.spec.*', ':!**/test/**'],
      { cwd: this.repo }
    );
    if (res.code !== 0) throw new Error(`git show failed: ${res.stderr}`);
    return res.stdout;
  }

  async dirtyPaths(repo?: string): Promise<string[]> {
    const targetRepo = repo || this.repo;
    const res = await this.exec('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: targetRepo });
    if (res.code !== 0) throw new Error(`git status failed: ${res.stderr}`);
    return res.stdout
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        // git status --porcelain format: XY PATH where XY are status chars (or space)
        // PATH starts at index 3 (after XY and space)
        // Do NOT trim the whole output first, as it would strip leading space from first line
        return line.slice(3);
      });
  }
}
