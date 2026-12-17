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
});
