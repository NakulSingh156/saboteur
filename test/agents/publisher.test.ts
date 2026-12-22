import { describe, it, expect, vi, beforeEach } from 'vitest';
import { publish, prBody, shortTitle } from '../../src/agents/publisher.js';
import { Mutant } from '../../src/agents/saboteur.js';
import { Proof } from '../../src/agents/prover.js';

const mockMutant: Mutant = {
  id: 'abc123',
  file: 'src/foo.ts',
  kind: 'synthetic',
  diff: '--- src/foo.ts\n+++ src/foo.ts\n@@ -1,1 +1,1 @@\n-foo\n+bar',
  description: 'test mutant',
  costUsd: 0.001,
};

const mockProof: Proof = {
  passesOnMain: true,
  failsOnMutant: true,
  suiteGreenOnMain: true,
  mainOutput: 'test passed',
  mutantOutput: 'test failed',
};

describe('publisher', () => {
  let deps: any;
  let execMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    execMock = vi.fn();
    deps = {
      exec: execMock,
      git: {},
      cfg: { publish: true, targetPrRepo: 'owner/repo', targetBaseBranch: 'main' },
    };
  });

  it('skips when publish is off', async () => {
    const result = await publish({ ...deps, cfg: { publish: false } }, '', {} as any, '', {} as any, '');
    expect(result.skipped).toBe("PUBLISH not set");
  });

  it('skips when targetPrRepo is not configured but publish is on', async () => {
    const result = await publish({ ...deps, cfg: { publish: true } }, '', mockMutant, '', mockProof, '');
    expect(result.skipped).toBe("TARGET_PR_REPO not configured");
  });

  it('prBody formats correctly with proof table and diff', () => {
    const body = prBody(mockMutant, mockProof, 'run-123', 'test/foo.test.ts');
    expect(body).toContain('Saboteur mutant abc123');
    expect(body).toContain('test mutant');
    expect(body).toContain('run-123');
    expect(body).toContain('```diff');
    expect(body).toContain('--- src/foo.ts');
    expect(body).toContain('+++ src/foo.ts');
    expect(body).toContain('| Passes on main | ✅ |');
    expect(body).toContain('| Fails with the bug | ✅ |');
    expect(body).toContain('| Full suite green on main | ✅ |');
    expect(body).toContain('Opened by Saboteur');
  });

  it('prBody includes test path under ## Test and source file after Covers:', () => {
    const body = prBody(mockMutant, mockProof, 'run-123', 'test/foo.test.ts');
    expect(body).toContain('## Test');
    expect(body).toContain('`test/foo.test.ts`');
    expect(body).toContain('Covers: `src/foo.ts`');
  });

  it('shortTitle keeps short text unchanged', () => {
    expect(shortTitle('hello world', 50)).toBe('hello world');
  });

  it('shortTitle cuts long text at a word boundary with ellipsis and length <= max+1', () => {
    const result = shortTitle('This is a very long description that exceeds the maximum length', 30);
    expect(result.length).toBeLessThanOrEqual(31); // max + 1 for ellipsis
    expect(result).toMatch(/…$/);
    expect(result).not.toMatch(/\s$/); // never ends with space
  });

  it('shortTitle uses only the first sentence', () => {
    const result = shortTitle('First sentence. Second sentence.', 50);
    expect(result).toBe('First sentence.');
  });

  it('shortTitle never ends in a space', () => {
    expect(shortTitle('hello', 50)).not.toMatch(/\s$/);
    expect(shortTitle('hello world this is very long text that needs truncation', 10)).not.toMatch(/\s$/);
  });

  it('publish creates branch, commits, pushes and creates PR with correct args', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 }) // git remote get-url origin
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'no existing pr', timedOut: false, durationMs: 0 }) // gh pr list fails/returns non-zero
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git checkout -B
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git add
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git commit
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git push
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/1\n', stderr: '', timedOut: false, durationMs: 0 }); // gh pr create

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');

    expect(result.url).toBe('https://github.com/owner/repo/pull/1');
    expect(execMock).toHaveBeenCalledTimes(7);
    expect(execMock).toHaveBeenNthCalledWith(1, 'git', ['remote', 'get-url', 'origin'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(2, 'gh', ['pr', 'list', '--repo', 'owner/repo', '--head', 'saboteur/abc123', '--state', 'all', '--json', 'url', '--jq', '.[0].url // ""'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(3, 'git', ['checkout', '-B', 'saboteur/abc123'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(4, 'git', ['add', 'test/foo.test.ts'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(5, 'git', ['commit', '-m', 'test: cover test mutant (saboteur abc123)'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(6, 'git', ['push', 'origin', 'saboteur/abc123'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(7, 'gh', ['pr', 'create', '--repo', 'owner/repo', '--base', 'main', '--head', 'saboteur/abc123', '--title', 'Add test: test mutant', '--body-file', expect.stringContaining('saboteur-pr-abc123')], { cwd: '/main-wt' });
  });

  it('publish returns skipped when gh pr create fails', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'gh error message', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');

    expect(result.skipped).toContain('gh pr create failed: gh error message');
  });

  it('publish returns skipped when git remote get-url fails', async () => {
    execMock
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'no remote', timedOut: false, durationMs: 0 })
      .mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.skipped).toContain('git remote get-url origin failed: no remote');
  });

  it('publish returns skipped when origin does not match targetPrRepo (https)', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/other/repo.git\n', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.skipped).toBe('origin other/repo is not TARGET_PR_REPO owner/repo');
  });

  it('publish returns skipped when origin does not match targetPrRepo (git@)', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'git@github.com:other/repo.git\n', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.skipped).toBe('origin other/repo is not TARGET_PR_REPO owner/repo');
  });

  it('publish returns skipped when git push fails', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'push failed error', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.skipped).toContain('git push failed: push failed error');
  });

  it('parses https origin URL correctly', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/1\n', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.url).toBe('https://github.com/owner/repo/pull/1');
  });

  it('parses git@ origin URL correctly', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'git@github.com:owner/repo\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/1\n', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.url).toBe('https://github.com/owner/repo/pull/1');
  });

  it('runs format command before git add when targetFormatCmd is configured', async () => {
    const depsWithFormat = {
      ...deps,
      cfg: { ...deps.cfg, targetFormatCmd: ['npx', 'prettier', '--write'] },
    };
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 }) // git remote get-url origin
      .mockResolvedValueOnce({ code: 0, stdout: '\n', stderr: '', timedOut: false, durationMs: 0 }) // gh pr list
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git checkout -B
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // npx prettier --write test/foo.test.ts
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git add
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git commit
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git push
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/1\n', stderr: '', timedOut: false, durationMs: 0 }); // gh pr create

    const result = await publish(depsWithFormat, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.url).toBe('https://github.com/owner/repo/pull/1');
    expect(execMock).toHaveBeenNthCalledWith(4, 'npx', ['prettier', '--write', 'test/foo.test.ts'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(5, 'git', ['add', 'test/foo.test.ts'], { cwd: '/main-wt' });
  });

  it('skips and returns existing PR url when pr already exists', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/42\n', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.skipped).toBe('PR already exists: https://github.com/owner/repo/pull/42');
    expect(execMock).toHaveBeenCalledTimes(2);
  });

  it('uses targetBaseBranch from config when creating PR', async () => {
    const depsWithBase = {
      ...deps,
      cfg: { ...deps.cfg, targetBaseBranch: 'develop' },
    };
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/1\n', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(depsWithBase, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.url).toBe('https://github.com/owner/repo/pull/1');
    expect(execMock).toHaveBeenNthCalledWith(7, 'gh', ['pr', 'create', '--repo', 'owner/repo', '--base', 'develop', '--head', 'saboteur/abc123', '--title', 'Add test: test mutant', '--body-file', expect.any(String)], { cwd: '/main-wt' });
  });

  it('does not force push when gh pr list fails', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'gh cli error', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/1\n', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.url).toBe('https://github.com/owner/repo/pull/1');
    expect(execMock).toHaveBeenNthCalledWith(6, 'git', ['push', 'origin', 'saboteur/abc123'], { cwd: '/main-wt' });
  });

  it('skips when format command exits non-zero', async () => {
    const depsWithFormat = {
      ...deps,
      cfg: { ...deps.cfg, targetFormatCmd: ['npx', 'prettier', '--write'] },
    };
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 }) // git remote get-url origin
      .mockResolvedValueOnce({ code: 0, stdout: '\n', stderr: '', timedOut: false, durationMs: 0 }) // gh pr list
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git checkout -B
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'format error details', timedOut: false, durationMs: 0 }); // npx prettier --write test/foo.test.ts

    const result = await publish(depsWithFormat, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.skipped).toContain('format failed: format error details');
    expect(execMock).toHaveBeenCalledTimes(4); // Should not proceed to git add
  });

  it('replaces a leftover branch of a crashed publish when no PR uses it', async () => {
    execMock.mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 });
    await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(execMock).toHaveBeenCalledWith('git', ['push', '--force', 'origin', 'saboteur/abc123'], { cwd: '/main-wt' });
  });
});
