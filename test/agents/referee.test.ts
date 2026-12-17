import { describe, it, expect, vi } from "vitest";
import { referee } from "../../src/agents/referee.js";
import { Exec } from "../../src/exec.js";
import { Config } from "../../src/config.js";

describe("referee", () => {
  it("verdict survived on code 0", async () => {
    const mockExec: Exec = async () => ({ code: 0, stdout: "pass", stderr: "", timedOut: false, durationMs: 10 });
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const result = await referee({ exec: mockExec, cfg }, "/tmp/wt");
    expect(result.verdict).toBe("survived");
  });

  it("verdict killed on non-zero exit", async () => {
    const mockExec: Exec = async () => ({ code: 1, stdout: "fail", stderr: "", timedOut: false, durationMs: 10 });
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const result = await referee({ exec: mockExec, cfg }, "/tmp/wt");
    expect(result.verdict).toBe("killed");
  });

  it("verdict broken on timeout", async () => {
    const mockExec: Exec = async () => ({ code: 1, stdout: "", stderr: "", timedOut: true, durationMs: 10 });
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const result = await referee({ exec: mockExec, cfg }, "/tmp/wt");
    expect(result.verdict).toBe("broken");
  });

  it("verdict broken on syntax error", async () => {
    const mockExec: Exec = async () => ({ code: 1, stdout: "SyntaxError: unexpected token", stderr: "", timedOut: false, durationMs: 10 });
    const cfg = { targetTestCmd: ["npx", "vitest"] } as Config;
    const result = await referee({ exec: mockExec, cfg }, "/tmp/wt");
    expect(result.verdict).toBe("broken");
  });
});
