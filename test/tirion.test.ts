import { describe, it, expect, vi } from "vitest";
import { parseResultJson, isRetryable, tirionArgs, createOmegaTirionRunner, type TirionRequest } from "../src/tirion.js";
import { SubagentSupervisor, InMemorySubagentSessionStore, LocalSandbox } from "@future-agi/omega-core";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

describe("parseResultJson", () => {
  it("parses success", () => {
    const input = '{"schema_version":1,"session_id":"sess_1","outcome":{"status":"completed"},"exit_code":0,"final_text":"done\\nBUG: x","usage":{"session":{"estimated_usd_micros":4976}}}';
    const result = parseResultJson(input);
    expect(result.ok).toBe(true);
    expect(result.costUsd).toBe(0.004976);
  });
  it("parses failure", () => {
    const input = '{"schema_version":1,"session_id":"sess_2","outcome":{"status":"cancelled"},"exit_code":143,"usage":{"session":{"estimated_usd_micros":null}},"error":"This model is currently experiencing high demand."}';
    const result = parseResultJson(input);
    expect(result.ok).toBe(false);
    expect(result.costUsd).toBe(null);
    expect(isRetryable(result.exitCode, result.error)).toBe(true);
  });
  it("handles invalid json", () => {
    expect(parseResultJson("not json").ok).toBe(false);
    expect(parseResultJson("not json").exitCode).toBe(-1);
  });
});

describe("isRetryable", () => {
  it("works", () => {
    expect(isRetryable(75)).toBe(true);
    expect(isRetryable(143)).toBe(true);
    expect(isRetryable(1, "429")).toBe(true);
    expect(isRetryable(1, "quota")).toBe(true);
    expect(isRetryable(1, "syntax error")).toBe(false);
  });
});

describe("tirionArgs", () => {
  it("generates args", () => {
    const req: TirionRequest = { prompt: "hi", cwd: "/tmp", mode: "ask", models: ["m"], timeoutS: 10, label: "test" };
    expect(tirionArgs(req, "m")).toContain("/tmp");
  });
});

describe("createOmegaTirionRunner", () => {
  it("runs attempts", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tirion-"));
    const bin = path.join(tmpDir, "fake-tirion.js");
    await fs.writeFile(bin, `#!/usr/bin/env node
if (process.argv.includes("bad-model")) {
  process.stdout.write('{"outcome":{"status":"failed"},"exit_code":143,"error":"high demand"}');
} else {
  process.stdout.write('{"outcome":{"status":"completed"},"exit_code":0,"final_text":"ok"}');
}
`);
    await fs.chmod(bin, 0o755);

    const supervisor = new SubagentSupervisor({ store: new InMemorySubagentSessionStore() });
    const sandbox = new LocalSandbox(tmpDir);
    const runner = createOmegaTirionRunner({ bin, supervisor, sandbox, runId: "test-run" });

    const req: TirionRequest = { prompt: "hi", cwd: tmpDir, mode: "ask", models: ["bad-model", "good"], timeoutS: 5, label: "test" };
    const res = await runner(req);
    expect(res.ok).toBe(true);
    expect(res.model).toBe("good");
    expect(res.attempts.length).toBe(2);
  });
});
