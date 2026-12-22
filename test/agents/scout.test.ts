import { describe, it, expect, vi } from 'vitest';
import { scout } from '../../src/agents/scout.js';
import { Git } from '../../src/git.js';
import { Sonar } from '../../src/sonar.js';
import { Config } from '../../src/config.js';
import { Memory } from '../../src/memory.js';

describe('scout', () => {
  it('should choose a synthetic target using weighted random', async () => {
    const git = {} as Git;
    const sonar = { issuesByFile: vi.fn().mockResolvedValue({}) } as unknown as Sonar;
    const cfg = { targetSrcGlob: 'src', sonarProject: 'test' } as Config;
    const memory = { files: {} } as Memory;
    const listSrcFiles = vi.fn().mockResolvedValue([
      { file: 'src/a.ts', lines: 10 },
      { file: 'src/b.ts', lines: 20 },
    ]);
    const rng = vi.fn().mockReturnValue(0.9); // Should pick the second file
    const cycle = 1;
    const usedCommits = new Set<string>();

    const target = await scout({ git, sonar, cfg, memory, listSrcFiles, rng, cycle, usedCommits });
    expect(target.kind).toBe('synthetic');
    expect(target.file).toBe('src/b.ts');
  });

  it('should resurrect on cycle 3', async () => {
    const git = {
      fixCommits: vi.fn().mockResolvedValue([{ sha: 'abc', subject: 'fix: something' }]),
      showPatch: vi.fn().mockResolvedValue('--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new')
    } as unknown as Git;
    const sonar = { issuesByFile: vi.fn().mockResolvedValue({}) } as unknown as Sonar;
    const cfg = { targetSrcGlob: 'src', sonarProject: 'test' } as Config;
    const memory = { files: {} } as Memory;
    const listSrcFiles = vi.fn().mockResolvedValue([
      { file: 'src/a.ts', lines: 10 },
    ]);
    const rng = vi.fn();
    const cycle = 3;
    const usedCommits = new Set<string>();

    const target = await scout({ git, sonar, cfg, memory, listSrcFiles, rng, cycle, usedCommits });
    expect(target.kind).toBe('resurrection');
    expect(target.file).toBe('src/a.ts');
    expect(usedCommits.has('abc')).toBe(true);
  });

  it('resurrection: skips candidates that do not reverse-apply, marks them dead, and picks the first that does', async () => {
    const git = {
      fixCommits: vi.fn().mockResolvedValue([
        { sha: 'aaa', subject: 'fix: broken resurrect' },
        { sha: 'bbb', subject: 'fix: working resurrect' },
      ]),
      showPatch: vi.fn().mockResolvedValue('--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new'),
      // 'aaa' does not reverse-apply onto the current code; 'bbb' does; any
      // later candidate fails.
      canApplyPatch: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValue(false),
    } as unknown as Git;
    const sonar = { issuesByFile: vi.fn().mockResolvedValue({}) } as unknown as Sonar;
    const cfg = { targetRepo: '/target-repo', targetSrcGlob: 'src', sonarProject: 'test' } as Config;
    const memory = { files: {} } as Memory;
    const listSrcFiles = vi.fn().mockResolvedValue([
      { file: 'src/a.ts', lines: 10 },
    ]);
    const rng = vi.fn();
    const cycle = 3;
    const usedCommits = new Set<string>();

    const target = await scout({ git, sonar, cfg, memory, listSrcFiles, rng, cycle, usedCommits });

    // The precheck must be consulted for every candidate, in reverse (un-apply)
    // mode, against the target repo.
    expect(git.canApplyPatch).toHaveBeenCalledWith(cfg.targetRepo, expect.any(String), true);
    // 'aaa' does not reverse-apply; 'bbb' does, so 'bbb' is the resurrection target.
    expect(target.kind).toBe('resurrection');
    expect(target.commit?.sha).toBe('bbb');
    // The failed candidate is marked dead so it is never tried again.
    expect(memory.deadCommits).toContain('aaa');

    // Second scout pass with fresh usedCommits: 'aaa' is skipped without a
    // precheck call because it is already dead; only 'bbb' is consulted again.
    usedCommits.clear();
    const target2 = await scout({ git, sonar, cfg, memory, listSrcFiles, rng, cycle, usedCommits });
    expect(target2.kind).not.toBe('resurrection');
    expect(git.canApplyPatch).toHaveBeenCalledTimes(3);
  });

  it('resurrection: falls back to a synthetic target when no candidate reverse-applies', async () => {
    const git = {
      fixCommits: vi.fn().mockResolvedValue([{ sha: 'abc', subject: 'fix: something' }]),
      showPatch: vi.fn().mockResolvedValue('--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new'),
      canApplyPatch: vi.fn().mockResolvedValue(false),
    } as unknown as Git;
    const sonar = { issuesByFile: vi.fn().mockResolvedValue({}) } as unknown as Sonar;
    const cfg = { targetRepo: '/target-repo', targetSrcGlob: 'src', sonarProject: 'test' } as Config;
    const memory = { files: {} } as Memory;
    const listSrcFiles = vi.fn().mockResolvedValue([
      { file: 'src/a.ts', lines: 10 },
    ]);
    const rng = vi.fn();
    const cycle = 3;
    const usedCommits = new Set<string>();

    const target = await scout({ git, sonar, cfg, memory, listSrcFiles, rng, cycle, usedCommits });
    expect(target.kind).toBe('synthetic');
    expect(target.commit).toBeUndefined();
    // The unusable candidate is marked dead instead of burning another cycle.
    expect(memory.deadCommits).toContain('abc');
  });

  it('scout skips a fix commit whose sha is in memory.usedCommits', async () => {
    const git = {
      fixCommits: vi.fn().mockResolvedValue([
        { sha: 'used1', subject: 'fix: already used' },
        { sha: 'fresh1', subject: 'fix: brand new' },
      ]),
      showPatch: vi.fn().mockResolvedValue('--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new'),
      canApplyPatch: vi.fn().mockResolvedValue(true),
    } as unknown as Git;
    const sonar = { issuesByFile: vi.fn().mockResolvedValue({}) } as unknown as Sonar;
    const cfg = { targetRepo: '/target-repo', targetSrcGlob: 'src', sonarProject: 'test' } as Config;
    const memory = { files: {}, usedCommits: ['used1'] } as Memory;
    const listSrcFiles = vi.fn().mockResolvedValue([
      { file: 'src/a.ts', lines: 10 },
    ]);
    const rng = vi.fn();
    const cycle = 3;
    const usedCommits = new Set<string>();

    const target = await scout({ git, sonar, cfg, memory, listSrcFiles, rng, cycle, usedCommits });
    expect(target.kind).toBe('resurrection');
    expect(target.commit?.sha).toBe('fresh1');
  });
});
