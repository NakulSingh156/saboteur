import { describe, it, expect, vi, beforeEach } from 'vitest';
import { publish, prBody } from '../../src/agents/publisher.js';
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
      cfg: { publish: true },
    };
  });

  it('skips when publish is off', async () => {
    const result = await publish({ ...deps, cfg: { publish: false } }, '', {} as any, '', {} as any, '');
    expect(result.skipped).toBe("PUBLISH not set");
  });

  it('prBody formats correctly', () => {
    const body = prBody(mockMutant, mockProof, 'run-123');
    expect(body).toContain('Saboteur mutant abc123');
    expect(body).toContain('test mutant');
    expect(body).toContain('run-123');
  });

  it('publish creates branch, commits, pushes and creates PR', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 }) // git remote get-url origin
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git checkout -b
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git add
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git commit
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 }) // git push
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo/pull/1\n', stderr: '', timedOut: false, durationMs: 0 }); // gh pr create

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    
    expect(result.url).toBe('https://github.com/owner/repo/pull/1');
    expect(execMock).toHaveBeenCalledTimes(6);
    expect(execMock).toHaveBeenNthCalledWith(1, 'git', ['remote', 'get-url', 'origin'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(2, 'git', ['checkout', '-b', 'saboteur/abc123'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(3, 'git', ['add', 'test/foo.test.ts'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(4, 'git', ['commit', '-m', 'test: catch test mutant (saboteur abc123)'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(5, 'git', ['push', 'origin', 'saboteur/abc123'], { cwd: '/main-wt' });
    expect(execMock).toHaveBeenNthCalledWith(6, 'gh', ['pr', 'create', '--repo', 'https://github.com/owner/repo.git', '--base', 'main', '--head', 'saboteur/abc123', '--title', 'Fix: test mutant', '--body-file', expect.stringContaining('saboteur-pr-abc123')], { cwd: '/main-wt' });
  });

  it('publish returns empty url when gh pr create fails', async () => {
    execMock
      .mockResolvedValueOnce({ code: 0, stdout: 'https://github.com/owner/repo.git\n', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 })
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'error', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    
    expect(result.url).toBe('');
  });

  it('publish returns empty url when git remote get-url fails', async () => {
    execMock
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'no remote', timedOut: false, durationMs: 0 })
      // Subsequent calls would fail but function continues
      .mockResolvedValue({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 });

    const result = await publish(deps, '/main-wt', mockMutant, 'test/foo.test.ts', mockProof, 'run-123');
    expect(result.url).toBe('');
  });
});
