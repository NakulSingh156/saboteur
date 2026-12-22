import { describe, it, expect, vi } from "vitest";
import { hunterPrompt, hunt } from "../../src/agents/hunter.js";
import { Mutant } from "../../src/agents/saboteur.js";
import { TirionResult, TirionRunner } from "../../src/tirion.js";
import { Git } from "../../src/git.js";
import { Exec, ExecResult } from "../../src/exec.js";
import { Config } from "../../src/config.js";

const mockMutant: Mutant = { id: "abc123", file: "src/foo.ts", kind: "synthetic", diff: "- x\n+ y", description: "test bug", costUsd: null };
const testPath = "test/saboteur/abc123.test.ts";
const worktree = "/tmp/worktree";
const mockCode = `import { describe, it, expect } from "vitest";
import { something } from "../../src";

describe("test", () => {
  it("works", () => { expect(true).toBe(true); });
});`;

const mockTirionResult = (override: Partial<TirionResult> = {}): TirionResult => ({
  ok: true,
  text: mockCode,
  costUsd: 0.01,
  exitCode: 0,
  attempts: [],
  ...override,
});

const mockExecResult = (override: Partial<ExecResult> = {}): ExecResult => ({
  code: 0,
  stdout: `?? ${testPath}\n`,
  stderr: "",
  timedOut: false,
  durationMs: 10,
  ...override,
});

const createDeps = (overrides: Partial<{
  tirion: TirionRunner;
  git: Git;
  exec: Exec;
  cfg: Config;
  worktree: string;
  readFile: (path: string) => Promise<string>;
}> = {}) => {
  const mockGit = {
    resetHard: vi.fn().mockResolvedValue(undefined),
    uncommit: vi.fn().mockResolvedValue(undefined),
    headSha: vi.fn().mockResolvedValue("abc123"),
    addWorktree: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    diff: vi.fn().mockResolvedValue(""),
    applyPatch: vi.fn().mockResolvedValue(true),
    fixCommits: vi.fn().mockResolvedValue([]),
    showPatch: vi.fn().mockResolvedValue(""),
  } as unknown as Git;
  return {
    tirion: vi.fn().mockResolvedValue(mockTirionResult()) as unknown as TirionRunner,
    git: mockGit,
    exec: vi.fn().mockResolvedValue(mockExecResult()) as unknown as Exec,
    cfg: {
      models: { hunter: ["model1"], saboteur: [] },
      tirionTimeoutS: 30,
      targetRepo: "",
      targetSrcGlob: "src",
      targetTestCmd: ["npx", "vitest", "run"],
      targetBaseBranch: "main",
      sonarUrl: "https://sonarcloud.io",
      maxRunUsd: 2,
      maxCycles: 50,
      maxHours: 8,
      hunterAttempts: 2,
      tirionBin: "tirion",
      publish: false,
      runsDir: "runs",
      stateDir: "state",
    } as Config,
    worktree,
    readFile: vi.fn().mockResolvedValue(mockCode),
    ...overrides,
  };
};

describe("hunter", () => {
  it("generates correct prompt", () => {
    const m: Mutant = { id: "123", file: "src/ufo.ts", kind: "synthetic", diff: "diff", description: "bug", costUsd: null };
    const prompt = hunterPrompt(m, "test/saboteur/123.test.ts");
    expect(prompt).toContain("src/ufo.ts");
    expect(prompt).toContain("test/saboteur/123.test.ts");
  });

  it("generates prompt with previousFailure", () => {
    const m: Mutant = { id: "123", file: "src/ufo.ts", kind: "synthetic", diff: "diff", description: "bug", costUsd: null };
    const prompt = hunterPrompt(m, "test/saboteur/123.test.ts", "previous error");
    expect(prompt).toContain("previous error");
  });
});

describe("hunt", () => {
  it("ok path: returns testPath and code on success", async () => {
    const deps = createDeps();
    const result = await hunt(deps, mockMutant, 1);
    expect(result).toEqual({ testPath, code: mockCode, costUsd: 0.01 });
    expect(deps.git.resetHard).not.toHaveBeenCalled();
  });

  it("tirion failure: returns error with cost", async () => {
    const deps = createDeps({
      tirion: vi.fn().mockResolvedValue(mockTirionResult({ ok: false, error: "model failed", costUsd: 0.005, exitCode: 1, text: "" })) as unknown as TirionRunner,
    });
    const result = await hunt(deps, mockMutant, 1);
    expect(result).toEqual({ error: "model failed", costUsd: 0.005 });
  });

  it("missing file: resets and returns error", async () => {
    const deps = createDeps({
      readFile: vi.fn().mockRejectedValue(new Error("ENOENT")),
    });
    const result = await hunt(deps, mockMutant, 1);
    expect(result).toEqual({ error: "Test file not created", costUsd: 0.01 });
    expect(deps.git.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("accepts a test the model committed: undoes the commit before checking git status", async () => {
    const deps = createDeps();
    await hunt(deps, mockMutant, 1);
    const uncommit = vi.mocked(deps.git.uncommit);
    expect(uncommit).toHaveBeenCalledWith(worktree);
    expect(uncommit.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deps.exec).mock.invocationCallOrder[0]);
  });

  it("guard failure: resets and returns error", async () => {
    const badCode = "no imports here";
    const deps = createDeps({
      tirion: vi.fn().mockResolvedValue(mockTirionResult({ text: badCode })) as unknown as TirionRunner,
      readFile: vi.fn().mockResolvedValue(badCode),
    });
    const result = await hunt(deps, mockMutant, 1);
    if ("error" in result) {
      expect(result.error).toContain("Hunter test validation failed");
    } else {
      throw new Error("Expected error result");
    }
    expect(deps.git.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("extra file touched: resets and returns error", async () => {
    const deps = createDeps({
      exec: vi.fn().mockResolvedValue(mockExecResult({ stdout: `?? ${testPath}\n?? extra.txt\n` })) as unknown as Exec,
    });
    const result = await hunt(deps, mockMutant, 1);
    if ("error" in result) {
      expect(result.error).toContain("Expected only");
    } else {
      throw new Error("Expected error result");
    }
    expect(deps.git.resetHard).toHaveBeenCalledWith(worktree);
  });

  it("previousFailure appears in prompt", async () => {
    const deps = createDeps();
    await hunt(deps, mockMutant, 1, "previous failure msg");
    const calledPrompt = (deps.tirion as ReturnType<typeof vi.fn>).mock.calls[0][0].prompt;
    expect(calledPrompt).toContain("previous failure msg");
  });
});