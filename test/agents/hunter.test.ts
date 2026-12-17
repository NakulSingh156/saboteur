import { describe, it, expect, vi } from "vitest";
import { hunterPrompt } from "../../src/agents/hunter.js";
import { Mutant } from "../../src/agents/saboteur.js";

describe("hunter", () => {
  it("generates correct prompt", () => {
    const m: Mutant = { id: "123", file: "src/ufo.ts", kind: "synthetic", diff: "diff", description: "bug", costUsd: null };
    const prompt = hunterPrompt(m, "test/saboteur/123.test.ts");
    expect(prompt).toContain("src/ufo.ts");
    expect(prompt).toContain("test/saboteur/123.test.ts");
  });
});
