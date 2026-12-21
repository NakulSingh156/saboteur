import { describe, it, expect, vi } from "vitest";
import { parseResultJson, isRetryable, isStall, tirionArgs, createOmegaTirionRunner, parseModelSpec, type TirionRequest } from "../src/tirion.js";
import { SubagentSupervisor, InMemorySubagentSessionStore, LocalSandbox } from "@future-agi/omega-core";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

describe("parseModelSpec", () => {
  it("parses provider:model from first colon", () => {
    expect(parseModelSpec("ollama:qwen2.5:7b")).toEqual({ provider: "ollama", model: "qwen2.5:7b" });
    expect(parseModelSpec("nvidia:nvidia/nemotron-3-ultra-550b-a55b")).toEqual({ provider: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" });
  });
  it("defaults to google when no colon", () => {
    expect(parseModelSpec("gemini-3.1-flash-lite")).toEqual({ provider: "google", model: "gemini-3.1-flash-lite" });
  });
});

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
  it("returns true for timeout-style failures", () => {
    expect(isRetryable(1, "timed out")).toBe(true);
    expect(isRetryable(1, "time limit")).toBe(true);
    expect(isRetryable(1, "stream reconnect")).toBe(true);
    expect(isRetryable(1, "connection")).toBe(true);
    expect(isRetryable(1, "410")).toBe(true);
    expect(isRetryable(1, "404 not found")).toBe(true);
    expect(isRetryable(1, "max_wait")).toBe(true);
    expect(isRetryable(-1, "")).toBe(true);
  });
});

describe("tirionArgs", () => {
  it("generates args with provider and model flags", () => {
    const req: TirionRequest = { prompt: "hi", cwd: "/tmp", mode: "ask", models: ["m"], timeoutS: 10, label: "test" };
    const args = tirionArgs(req, "nvidia:nvidia/nemotron-3-ultra-550b-a55b");
    expect(args).toContain("--build-provider-profile");
    expect(args).toContain("nvidia");
    expect(args).toContain("--build-base-model");
    expect(args).toContain("nvidia/nemotron-3-ultra-550b-a55b");
  });
  it("defaults to google when no colon", () => {
    const req: TirionRequest = { prompt: "hi", cwd: "/tmp", mode: "ask", models: ["m"], timeoutS: 10, label: "test" };
    const args = tirionArgs(req, "gemini-3.1-flash-lite");
    expect(args).toContain("--build-provider-profile");
    expect(args).toContain("google");
    expect(args).toContain("--build-base-model");
    expect(args).toContain("gemini-3.1-flash-lite");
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

describe("isStall", () => {
  it("treats timeouts, stream stalls, rate limits and overload as stalls", () => {
    expect(isStall(143)).toBe(true);
    expect(isStall(75)).toBe(true);
    expect(isStall(1, "the run's time limit ended it while the provider was being retried (--timeout 15m 00s): stream reconnect")).toBe(true);
    expect(isStall(1, "request timed out")).toBe(true);
    expect(isStall(1, "429 Too Many Requests")).toBe(true);
    expect(isStall(1, "RESOURCE_EXHAUSTED: quota exceeded")).toBe(true);
    expect(isStall(1, "503 Service Unavailable")).toBe(true);
    expect(isStall(1, "model is under high demand")).toBe(true);
  });

  it("does not treat success or ordinary failures as stalls", () => {
    expect(isStall(0)).toBe(false);
    expect(isStall(1)).toBe(false);
    expect(isStall(1, "400 Bad Request: invalid tool call")).toBe(false);
  });
});

describe("createOmegaTirionRunner model cooldown", () => {
  const stallJson = '{"outcome":{"status":"cancelled"},"exit_code":1,"error":"the run\'s time limit ended it while the provider was being retried: stream reconnect"}';
  const okJson = '{"outcome":{"status":"completed"},"exit_code":0,"final_text":"ok"}';
  const hardFailJson = '{"outcome":{"status":"failed"},"exit_code":1,"error":"400 Bad Request: invalid tool call"}';

  // Fake supervisor: each model's next outcome comes from a queue; records which models were started.
  function fakeSupervisor(outcomes: Record<string, string[]>) {
    const started: string[] = [];
    let n = 0;
    const stdoutById = new Map<string, string>();
    const supervisor = {
      start: vi.fn(async (spec: { profile: { args: string[] } }) => {
        const args = spec.profile.args;
        const model = args[args.indexOf("--build-base-model") + 1];
        started.push(model);
        const queue = outcomes[model] ?? [];
        const stdout = queue.length > 1 ? queue.shift()! : (queue[0] ?? okJson);
        const id = `rec-${++n}`;
        stdoutById.set(id, stdout);
        return { id };
      }),
      wait: vi.fn(async (id: string) => ({ result: { stdout: stdoutById.get(id) ?? "" } })),
    };
    return { supervisor: supervisor as unknown as SubagentSupervisor, started };
  }

  function makeRunner(outcomes: Record<string, string[]>, extra: { log?: { append: ReturnType<typeof vi.fn> } } = {}) {
    let clock = 1_000_000;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const { supervisor, started } = fakeSupervisor(outcomes);
    const runner = createOmegaTirionRunner({
      bin: "tirion",
      supervisor,
      sandbox: {} as unknown as LocalSandbox,
      runId: "r",
      log: extra.log as never,
      cooldownMs: 30 * 60_000,
      now: () => clock,
      sleep,
    });
    const advance = (ms: number) => { clock += ms; };
    return { runner, started, sleep, advance };
  }

  const req = (models: string[]): TirionRequest => ({ prompt: "p", cwd: "/w", mode: "build", models, timeoutS: 60, label: "saboteur" });

  it("skips a model that stalled on an earlier request and goes straight to the backup", async () => {
    const { runner, started } = makeRunner({ A: [stallJson], B: [okJson] });
    const first = await runner(req(["A", "B"]));
    expect(first.ok).toBe(true);
    expect(started).toEqual(["A", "B"]);

    const second = await runner(req(["A", "B"]));
    expect(second.ok).toBe(true);
    expect(second.model).toBe("B");
    expect(started).toEqual(["A", "B", "B"]);
  });

  it("tries the stalled model first again once its cooldown has passed", async () => {
    const { runner, started, advance } = makeRunner({ A: [stallJson, okJson], B: [okJson] });
    await runner(req(["A", "B"]));
    advance(30 * 60_000 + 1);
    const res = await runner(req(["A", "B"]));
    expect(res.model).toBe("A");
    expect(started).toEqual(["A", "B", "A"]);
  });

  it("does not cool down a model after an ordinary (non-stall) failure", async () => {
    const { runner, started } = makeRunner({ A: [hardFailJson, okJson] });
    const first = await runner(req(["A", "B"]));
    expect(first.ok).toBe(false);
    const second = await runner(req(["A", "B"]));
    expect(second.ok).toBe(true);
    expect(started).toEqual(["A", "A"]);
  });

  it("when every model is cooling down, waits for the earliest one and tries only that model", async () => {
    const append = vi.fn(async () => ({}));
    const { runner, started, sleep, advance } = makeRunner({ A: [stallJson, okJson], B: [stallJson] }, { log: { append } });
    await runner(req(["A", "B"])); // A stalls at t0, B stalls at t0 (same fake time)
    advance(10 * 60_000);
    const res = await runner(req(["A", "B"]));
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(20 * 60_000);
    expect(append).toHaveBeenCalledWith(0, "models_cooling", expect.objectContaining({ waitMs: 20 * 60_000 }));
    expect(res.ok).toBe(true);
    expect(res.model).toBe("A");
    expect(started).toEqual(["A", "B", "A"]);
  });

  it("clears a model's cooldown after it succeeds", async () => {
    const { runner, started, advance } = makeRunner({ A: [stallJson, okJson, okJson], B: [okJson] });
    await runner(req(["A", "B"])); // A cools down
    advance(30 * 60_000 + 1);
    await runner(req(["A", "B"])); // A succeeds
    await runner(req(["A", "B"])); // A is used first again
    expect(started).toEqual(["A", "B", "A", "A"]);
  });
});
