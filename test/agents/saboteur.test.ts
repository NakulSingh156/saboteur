import { describe, it, expect, vi, beforeEach } from "vitest";
import { plantMutant } from "../../src/agents/saboteur.js";
import { Git } from "../../src/git.js";
import { TirionRunner } from "../../src/tirion.js";
import { Memory } from "../../src/memory.js";

describe("saboteur", () => {
  let mockTirion: any; // Using any for mock
  let mockGit: any;
  let mockMemory: Memory = { version: 1, files: {}, patterns: [] };
  const worktree = "/tmp/worktree";
  const cfg = {
    targetSrcGlob: "src/",
    models: { saboteur: ["gemini-3.1-flash-lite"] },
    tirionTimeoutS: 30,
  };

  beforeEach(() => {
    mockGit = {
      diff: vi.fn(),
      resetHard: vi.fn(),
      applyPatch: vi.fn(),
      showPatch: vi.fn(),
    } as unknown as Git;
    mockTirion = vi.fn();
  });

  it("should fail if Tirion returns failure", async () => {
    mockTirion.mockResolvedValue({ ok: false, exitCode: 1, text: "error" });
    await expect(plantMutant("src/agents/scout.ts", worktree, cfg, mockTirion, mockGit, mockMemory)).rejects.toThrow();
  });

  it("should fail if missing BUG line", async () => {
    mockTirion.mockResolvedValue({ ok: true, exitCode: 0, text: "No bug line here" });
    mockGit.diff.mockResolvedValue("diff content");
    await expect(plantMutant("src/agents/scout.ts", worktree, cfg, mockTirion, mockGit, mockMemory)).rejects.toThrow();
  });

  it("should fail if diff touches multiple files", async () => {
    mockTirion.mockResolvedValue({ ok: true, exitCode: 0, text: "Fixed. BUG: This is a bug." });
    mockGit.diff.mockResolvedValue("diff content involving two files");
    await expect(plantMutant("src/agents/scout.ts", worktree, cfg, mockTirion, mockGit, mockMemory)).rejects.toThrow();
  });
});
