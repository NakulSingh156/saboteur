import { describe, it, expect, vi } from "vitest";
import { prove } from "../../src/agents/prover.js";
import { Exec } from "../../src/exec.js";
import { Git } from "../../src/git.js";
import { Config } from "../../src/config.js";
import { Mutant } from "../../src/agents/saboteur.js";

describe("prover", () => {
  it("returns valid proof", async () => {
    let callCount = 0;
    const mockExec: Exec = async (cmd, args, opts) => {
      callCount++;
      if (cmd === "npx" && args.includes("vitest") && callCount === 1) return { code: 0, stdout: "pass", stderr: "", timedOut: false, durationMs: 10 };
      if (cmd === "npx" && args.includes("vitest") && callCount === 2) return { code: 1, stdout: "fail", stderr: "", timedOut: false, durationMs: 10 };
      return { code: 0, stdout: "ok", stderr: "", timedOut: false, durationMs: 10 };
    };
    const mockGit = { applyPatch: async () => true } as unknown as Git;
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const m = { diff: "patch" } as Mutant;
    
    const result = await prove({ exec: mockExec, git: mockGit, cfg }, "/tmp/wt", m, "test.test.ts");
    expect(result.passesOnMain).toBe(true);
    expect(result.failsOnMutant).toBe(true);
    expect(result.suiteGreenOnMain).toBe(true);
  });

  it("passes timeoutMs: 180000 to all three exec calls", async () => {
    const timeouts: (number | undefined)[] = [];
    const mockExec: Exec = async (cmd, args, opts) => {
      timeouts.push(opts.timeoutMs);
      return { code: 0, stdout: "ok", stderr: "", timedOut: false, durationMs: 10 };
    };
    const mockGit = { applyPatch: async () => true } as unknown as Git;
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const m = { diff: "patch" } as Mutant;

    await prove({ exec: mockExec, git: mockGit, cfg }, "/tmp/wt", m, "test.test.ts");
    expect(timeouts).toEqual([180000, 180000, 180000]);
  });

  it("treats timeout on main as passesOnMain false", async () => {
    let callCount = 0;
    const mockExec: Exec = async (cmd, args, opts) => {
      callCount++;
      if (callCount === 1) return { code: 0, stdout: "timeout", stderr: "", timedOut: true, durationMs: 10 };
      return { code: 0, stdout: "ok", stderr: "", timedOut: false, durationMs: 10 };
    };
    const mockGit = { applyPatch: async () => true } as unknown as Git;
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const m = { diff: "patch" } as Mutant;

    const result = await prove({ exec: mockExec, git: mockGit, cfg }, "/tmp/wt", m, "test.test.ts");
    expect(result.passesOnMain).toBe(false);
  });

  it("treats timeout on mutant as failsOnMutant true", async () => {
    let callCount = 0;
    const mockExec: Exec = async (cmd, args, opts) => {
      callCount++;
      if (callCount === 1) return { code: 0, stdout: "pass", stderr: "", timedOut: false, durationMs: 10 };
      if (callCount === 2) return { code: 0, stdout: "timeout", stderr: "", timedOut: true, durationMs: 10 };
      return { code: 0, stdout: "ok", stderr: "", timedOut: false, durationMs: 10 };
    };
    const mockGit = { applyPatch: async () => true } as unknown as Git;
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const m = { diff: "patch" } as Mutant;

    const result = await prove({ exec: mockExec, git: mockGit, cfg }, "/tmp/wt", m, "test.test.ts");
    expect(result.failsOnMutant).toBe(true);
  });

  it("gives suiteGreenOnMain false when reverse mutant patch fails", async () => {
    let patchCalls = 0;
    const mockExec: Exec = async () => ({ code: 0, stdout: "ok", stderr: "", timedOut: false, durationMs: 10 });
    const mockGit = { 
      applyPatch: async (_wt: string, _diff: string, reverse?: boolean) => {
        if (reverse) return false;
        return true;
      } 
    } as unknown as Git;
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const m = { diff: "patch" } as Mutant;

    const result = await prove({ exec: mockExec, git: mockGit, cfg }, "/tmp/wt", m, "test.test.ts");
    expect(result.suiteGreenOnMain).toBe(false);
  });
});
