import { describe, it, expect, vi, beforeEach } from "vitest";
import { plantMutant, saboteurPrompt } from "../../src/agents/saboteur.js";
import { Git } from "../../src/git.js";
import { TirionRunner, TirionResult } from "../../src/tirion.js";
import { Memory } from "../../src/memory.js";
import { Config } from "../../src/config.js";
import { Target } from "../../src/agents/scout.js";

describe("saboteur", () => {
  let mockTirion: TirionRunner;
  let mockGit: Git;
  let mockMemory: Memory;
  let mockCfg: Config;
  const worktree = "/tmp/worktree";

  const createTirionMock = (result: TirionResult): TirionRunner => {
    return vi.fn().mockResolvedValue(result) as unknown as TirionRunner;
  };

  const createGitMock = (overrides: Partial<Git> = {}): Git => {
    return {
      diff: vi.fn().mockResolvedValue(""),
      resetHard: vi.fn().mockResolvedValue(undefined),
      uncommit: vi.fn().mockResolvedValue(undefined),
      applyPatch: vi.fn().mockResolvedValue(true),
      showPatch: vi.fn().mockResolvedValue(""),
      headSha: vi.fn().mockResolvedValue(""),
      addWorktree: vi.fn().mockResolvedValue(undefined),
      removeWorktree: vi.fn().mockResolvedValue(undefined),
      fixCommits: vi.fn().mockResolvedValue([]),
      ...overrides,
    } as unknown as Git;
  };

  beforeEach(() => {
    mockGit = createGitMock();
    mockTirion = createTirionMock({ ok: true, text: "", costUsd: 0, exitCode: 0, attempts: [] });

    mockMemory = { version: 1, files: {}, patterns: [] };

    mockCfg = {
      targetRepo: "/repo",
      targetSrcGlob: "src",
      targetTestCmd: ["npx", "vitest", "run"],
      targetBaseBranch: "main",
      sonarUrl: "https://sonarcloud.io",
      sonarProject: "test",
      sonarToken: undefined,
      models: { saboteur: ["gemini-3.1-flash-lite"], hunter: [] },
      maxRunUsd: 2,
      maxCycles: 50,
      maxHours: 8,
      hunterAttempts: 2,
      tirionBin: "tirion",
      tirionTimeoutS: 600,
      publish: false,
      runsDir: "/tmp/runs",
      stateDir: "/tmp/state",
    };
  });

  const syntheticTarget: Target = {
    file: "src/agents/scout.ts",
    kind: "synthetic",
    reason: "test",
    score: 10,
  };

  const resurrectionTarget: Target = {
    file: "src/agents/scout.ts",
    kind: "resurrection",
    reason: "resurrection: fix off-by-one",
    score: 10,
    commit: { sha: "abc123", subject: "fix off-by-one" },
  };

  const okTirionResult: TirionResult = {
    ok: true,
    text: "Changed something. BUG: off-by-one in loop condition",
    costUsd: 0.001,
    exitCode: 0,
    attempts: [],
  };

  const singleFileDiff = `diff --git a/src/agents/scout.ts b/src/agents/scout.ts
index abc..def 100644
--- a/src/agents/scout.ts
+++ b/src/agents/scout.ts
@@ -1,4 +1,4 @@
-const x = 0;
+const x = 1;
`;
  const multiFileDiff = `diff --git a/src/agents/scout.ts b/src/agents/scout.ts
index abc..def 100644
--- a/src/agents/scout.ts
+++ b/src/agents/scout.ts
@@ -1,4 +1,4 @@
-const x = 0;
+const x = 1;
diff --git a/src/other.ts b/src/other.ts
index abc..def 100644
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,4 +1,4 @@
-const y = 0;
+const y = 1;
`;

  it("synthetic ok", async () => {
    mockTirion = createTirionMock(okTirionResult);
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValue(singleFileDiff) });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      syntheticTarget,
      mockMemory
    );

    expect("id" in result).toBe(true);
    if ("id" in result) {
      expect(result.kind).toBe("synthetic");
      expect(result.file).toBe("src/agents/scout.ts");
      expect(result.description).toBe("off-by-one in loop condition");
      expect(result.diff).toBe(singleFileDiff);
      expect(result.costUsd).toBe(0.001);
    }
  });

  it("uses the Saboteur timeout when set, else the Tirion timeout", async () => {
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValue(singleFileDiff) });

    mockTirion = createTirionMock(okTirionResult);
    await plantMutant({ tirion: mockTirion, git: mockGit, cfg: { ...mockCfg, saboteurTimeoutS: 300 }, worktree }, syntheticTarget, mockMemory);
    expect(vi.mocked(mockTirion).mock.calls[0][0].timeoutS).toBe(300);

    mockTirion = createTirionMock(okTirionResult);
    await plantMutant({ tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree }, syntheticTarget, mockMemory);
    expect(vi.mocked(mockTirion).mock.calls[0][0].timeoutS).toBe(600);
  });

  it("tirion failure -> rejected", async () => {
    mockTirion = createTirionMock({
      ok: false,
      text: "",
      costUsd: 0.002,
      exitCode: 1,
      error: "model error",
      attempts: [],
    });
    mockGit = createGitMock();

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      syntheticTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toContain("tirion failed");
      expect(result.costUsd).toBe(0.002);
    }
    expect(mockGit.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("missing BUG line -> rejected", async () => {
    mockTirion = createTirionMock({
      ok: true,
      text: "No bug line here",
      costUsd: 0.001,
      exitCode: 0,
      attempts: [],
    });
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValue(singleFileDiff) });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      syntheticTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toBe("missing BUG: line");
      expect(result.costUsd).toBe(0.001);
    }
    expect(mockGit.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("multi-file diff -> rejected", async () => {
    mockTirion = createTirionMock(okTirionResult);
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValue(multiFileDiff) });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      syntheticTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toContain("Must touch exactly one file");
      expect(result.costUsd).toBe(0.001);
    }
    expect(mockGit.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("resurrection ok", async () => {
    mockGit = createGitMock({
      showPatch: vi.fn().mockResolvedValue(singleFileDiff),
      applyPatch: vi.fn().mockResolvedValue(true),
      diff: vi.fn().mockResolvedValue(singleFileDiff),
    });
    mockTirion = createTirionMock({ ok: true, text: "", costUsd: 0, exitCode: 0, attempts: [] });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      resurrectionTarget,
      mockMemory
    );

    expect("id" in result).toBe(true);
    if ("id" in result) {
      expect(result.kind).toBe("resurrection");
      expect(result.file).toBe("src/agents/scout.ts");
      expect(result.description).toBe("resurrected: fix off-by-one");
      expect(result.diff).toBe(singleFileDiff);
      expect(result.commit).toBe("abc123");
      expect(result.costUsd).toBeNull();
    }
  });

  it("resurrection apply fails -> rejected", async () => {
    mockGit = createGitMock({
      showPatch: vi.fn().mockResolvedValue(singleFileDiff),
      applyPatch: vi.fn().mockResolvedValue(false),
    });
    mockTirion = createTirionMock({ ok: true, text: "", costUsd: 0, exitCode: 0, attempts: [] });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      resurrectionTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toBe("resurrection patch apply failed");
      expect(result.costUsd).toBeNull();
    }
    expect(mockGit.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("prompt contains avoid/survived lists", async () => {
    mockMemory.patterns = [
      { description: "killed bug 1", file: "a.ts", outcome: "killed", at: "2024-01-01" },
      { description: "killed bug 2", file: "b.ts", outcome: "killed", at: "2024-01-02" },
      { description: "proved bug 1", file: "c.ts", outcome: "proved", at: "2024-01-03" },
      { description: "proved bug 2", file: "d.ts", outcome: "proved", at: "2024-01-04" },
    ];

    mockTirion = createTirionMock(okTirionResult);
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValue(singleFileDiff) });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      syntheticTarget,
      mockMemory
    );

    expect("id" in result).toBe(true);
    // Check the prompt was called with avoid and survivedBefore
    expect(mockTirion).toHaveBeenCalled();
    const tirionCall = (mockTirion as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(tirionCall.prompt).toContain("Avoid these patterns");
    expect(tirionCall.prompt).toContain("killed bug 1");
    expect(tirionCall.prompt).toContain("killed bug 2");
    expect(tirionCall.prompt).toContain("already found and now have tests");
    expect(tirionCall.prompt).toContain("proved bug 1");
    expect(tirionCall.prompt).toContain("proved bug 2");
  });

  it("rejects a synthetic mutant that repeats a proved one", async () => {
    mockTirion = createTirionMock(okTirionResult);
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValue(singleFileDiff) });
    const provedDiffs = vi.fn().mockResolvedValue([{ id: "old123", diff: singleFileDiff }]);

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree, provedDiffs },
      syntheticTarget,
      mockMemory
    );

    expect(result).toEqual({ rejected: "duplicate of proved mutant old123", costUsd: 0.001 });
    expect(mockGit.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("keeps a synthetic mutant that differs from the proved ones", async () => {
    mockTirion = createTirionMock(okTirionResult);
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValue(singleFileDiff) });
    const other = singleFileDiff.replace("const x = 1;", "const x = 2;");
    const provedDiffs = vi.fn().mockResolvedValue([{ id: "old123", diff: other }]);

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree, provedDiffs },
      syntheticTarget,
      mockMemory
    );

    expect("id" in result).toBe(true);
  });

  it("rejects a resurrection that repeats a proved mutant, so the commit is marked dead", async () => {
    mockGit = createGitMock({
      showPatch: vi.fn().mockResolvedValue("patch"),
      applyPatch: vi.fn().mockResolvedValue(true),
      diff: vi.fn().mockResolvedValue(singleFileDiff),
    });
    const provedDiffs = vi.fn().mockResolvedValue([{ id: "old123", diff: singleFileDiff }]);

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree, provedDiffs },
      resurrectionTarget,
      mockMemory
    );

    expect(result).toEqual({ rejected: "resurrection duplicates proved mutant old123", costUsd: null });
    expect(mockGit.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("saboteurPrompt includes target file", () => {
    const prompt = saboteurPrompt(syntheticTarget, [], []);
    expect(prompt).toContain("src/agents/scout.ts");
    expect(prompt).toContain("BUG:");
  });

  it("empty diff after all models -> rejected", async () => {
    // Tirion succeeds but returns empty diff for all models
    const models = ['model1', 'model2', 'model3'];
    let modelIndex = 0;
    mockTirion = vi.fn().mockImplementation(async (req) => {
      modelIndex++;
      return { ok: true, text: "BUG: test", costUsd: 0.01, exitCode: 0, attempts: [] };
    }) as unknown as TirionRunner;
    mockGit = createGitMock({ 
      diff: vi.fn().mockResolvedValue(""), // empty diff
      resetHard: vi.fn().mockResolvedValue(undefined),
    });
    mockCfg.models.saboteur = models;

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      syntheticTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toBe("empty diff after all models");
    }
    expect(mockGit.resetHard).toHaveBeenCalledTimes(models.length);
  });

  it("a failed request is not repeated: the runner already tried every model", async () => {
    mockCfg.models.saboteur = ["model1", "model2", "model3"];
    mockTirion = createTirionMock({ ok: false, text: "", costUsd: 0.02, exitCode: 143, error: "time limit", attempts: [] });
    const result = await plantMutant({ tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree }, syntheticTarget, mockMemory);
    expect(result).toEqual({ rejected: "tirion failed: time limit", costUsd: 0.02 });
    expect(mockTirion).toHaveBeenCalledTimes(1);
  });

  it("after an empty diff asks only the later models, uses their answer and sums the cost", async () => {
    mockCfg.models.saboteur = ["model1", "model2", "model3"];
    const good = "diff --git a/src/agents/scout.ts b/src/agents/scout.ts\n--- a/src/agents/scout.ts\n+++ b/src/agents/scout.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n";
    mockGit = createGitMock({ diff: vi.fn().mockResolvedValueOnce("").mockResolvedValue(good), resetHard: vi.fn().mockResolvedValue(undefined) });
    const answer = (model: string, text: string, costUsd: number) => ({ ok: true, model, text, costUsd, exitCode: 0, attempts: [] });
    const tirion = vi.fn()
      .mockResolvedValueOnce(answer("model2", "BUG: nothing changed", 0.01))
      .mockResolvedValueOnce(answer("model3", "BUG: the real one", 0.02));
    const result = await plantMutant({ tirion: tirion as unknown as TirionRunner, git: mockGit, cfg: mockCfg, worktree }, syntheticTarget, mockMemory);
    expect(tirion.mock.calls[1][0]).toMatchObject({ models: ["model3"], waitForCooldown: false });
    expect(result).toMatchObject({ description: "the real one" });
    expect(result.costUsd).toBeCloseTo(0.03);
  });

  it("resurrection target missing commit -> rejected", async () => {
    const targetNoCommit: Target = {
      file: "src/agents/scout.ts",
      kind: "resurrection",
      reason: "test",
      score: 10,
    };

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      targetNoCommit,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toBe("resurrection target missing commit");
      expect(result.costUsd).toBeNull();
    }
  });

  it("resurrection apply fails adds sha to deadCommits", async () => {
    mockGit = createGitMock({
      showPatch: vi.fn().mockResolvedValue("patch"),
      applyPatch: vi.fn().mockResolvedValue(false),
      resetHard: vi.fn().mockResolvedValue(undefined),
    });
    mockTirion = createTirionMock({ ok: true, text: "", costUsd: 0, exitCode: 0, attempts: [] });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      resurrectionTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toBe("resurrection patch apply failed");
    }
    expect(mockMemory.deadCommits).toContain("abc123");
  });

  it("resurrection diff check fails adds sha to deadCommits", async () => {
    mockGit = createGitMock({
      showPatch: vi.fn().mockResolvedValue("patch"),
      applyPatch: vi.fn().mockResolvedValue(true),
      diff: vi.fn().mockResolvedValue("multi-file diff"),
      resetHard: vi.fn().mockResolvedValue(undefined),
    });
    mockTirion = createTirionMock({ ok: true, text: "", costUsd: 0, exitCode: 0, attempts: [] });

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      resurrectionTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toContain("Must touch exactly one file");
    }
    expect(mockMemory.deadCommits).toContain("abc123");
  });

  it("unknown target kind -> rejected", async () => {
    const unknownTarget: Target = {
      file: "src/agents/scout.ts",
      kind: "unknown" as any,
      reason: "test",
      score: 10,
    };

    const result = await plantMutant(
      { tirion: mockTirion, git: mockGit, cfg: mockCfg, worktree },
      unknownTarget,
      mockMemory
    );

    expect("rejected" in result).toBe(true);
    if ("rejected" in result) {
      expect(result.rejected).toBe("unknown target kind");
      expect(result.costUsd).toBeNull();
    }
  });
});