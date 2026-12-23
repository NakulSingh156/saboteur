import { describe, it, expect, vi } from "vitest";
import { parseResultJson, retryAfterMs, isStall, isConnectionDrop, failureReason, tirionArgs, createOmegaTirionRunner, parseModelSpec, type TirionRequest } from "../src/tirion.js";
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
  });
  it("handles invalid json", () => {
    expect(parseResultJson("not json").ok).toBe(false);
    expect(parseResultJson("not json").exitCode).toBe(-1);
  });
});

describe("retryAfterMs", () => {
  it("reads the wait the provider asks for", () => {
    expect(retryAfterMs("limit: 250000. Please retry in 59.36s.")).toBeCloseTo(59_360);
    expect(retryAfterMs("Please retry in 12h46m59.5s.")).toBeCloseTo((12 * 3600 + 46 * 60 + 59.5) * 1000);
    expect(retryAfterMs("Please retry in 2m")).toBe(120_000);
  });
  it("is null when there is no usable wait", () => {
    expect(retryAfterMs()).toBeNull();
    expect(retryAfterMs("429 Too Many Requests")).toBeNull();
    expect(retryAfterMs("retry in a while")).toBeNull();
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

describe("isConnectionDrop", () => {
  it("recognises a failed lookup of the provider's address", () => {
    expect(isConnectionDrop("Couldn't reach the provider after retrying: error sending request for url (https://x): dns error: failed to lookup address information: Try again")).toBe(true);
  });

  it("does not match slow, overloaded or missing errors", () => {
    expect(isConnectionDrop()).toBe(false);
    expect(isConnectionDrop("the run's time limit ended it while the provider was being retried: stream reconnect")).toBe(false);
    expect(isConnectionDrop("503 Service Unavailable")).toBe(false);
  });
});

describe("failureReason", () => {
  it("says in plain words why a model call failed", () => {
    expect(failureReason(75, "Couldn't reach the provider: dns error")).toBe("connection dropped");
    expect(failureReason(1, "RESOURCE_EXHAUSTED")).toBe("out of quota");
    expect(failureReason(143, "interrupted by termination signal (SIGTERM)")).toBe("too slow, stopped at the time limit");
    expect(failureReason(1, "400 Bad Request")).toBe("400 Bad Request");
    expect(failureReason(2)).toBe("exit 2");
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

  function makeRunner(outcomes: Record<string, string[]>, extra: { log?: { append: ReturnType<typeof vi.fn>; lastCycle: number }; shouldStop?: () => boolean } = {}) {
    let clock = 1_000_000;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const { supervisor, started } = fakeSupervisor(outcomes);
    const runner = createOmegaTirionRunner({
      bin: "tirion",
      supervisor,
      sandbox: {} as unknown as LocalSandbox,
      runId: "r",
      log: extra.log as never,
      shouldStop: extra.shouldStop,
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

  it("moves on after an ordinary failure, without cooling that model down", async () => {
    const { runner, started } = makeRunner({ A: [hardFailJson, okJson], B: [okJson] });
    expect((await runner(req(["A", "B"]))).model).toBe("B");
    expect((await runner(req(["A", "B"]))).model).toBe("A");
    expect(started).toEqual(["A", "B", "A"]);
  });

  it("moves on when the output is incomplete or cannot be parsed", async () => {
    const incomplete = '{"outcome":{"status":"incomplete"},"exit_code":1}';
    const { runner, started } = makeRunner({ A: [incomplete], B: ["not json"], C: [okJson] });
    expect((await runner(req(["A", "B", "C"]))).model).toBe("C");
    expect(started).toEqual(["A", "B", "C"]);
  });

  it("returns the last error and the cost of every attempt when all models fail", async () => {
    const fail = (error: string, usd: number) =>
      JSON.stringify({ outcome: { status: "failed" }, exit_code: 1, error, usage: { session: { estimated_usd_micros: usd } } });
    const { runner } = makeRunner({ A: [fail("first", 1000)], B: [fail("second", 2000)] });
    const res = await runner(req(["A", "B"]));
    expect(res).toMatchObject({ ok: false, error: "second", exitCode: 1 });
    expect(res.costUsd).toBeCloseTo(0.003);
    expect(res.attempts).toHaveLength(2);
  });

  it("clears what a failed model left behind before the next one starts", async () => {
    const { runner, started } = makeRunner({ A: [stallJson], B: [okJson] });
    const seen: string[][] = [];
    await runner({ ...req(["A", "B"]), beforeRetry: async () => { seen.push([...started]); } });
    expect(seen).toEqual([["A"]]);
  });

  it("when every model is cooling down, waits for the earliest one and tries only that model", async () => {
    const append = vi.fn(async () => ({}));
    const { runner, started, sleep, advance } = makeRunner({ A: [stallJson, okJson], B: [stallJson] }, { log: { append, lastCycle: 7 } });
    await runner(req(["A", "B"])); // A stalls at t0, B stalls at t0 (same fake time)
    advance(10 * 60_000);
    const res = await runner(req(["A", "B"]));
    expect(sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0)).toBe(20 * 60_000);
    expect(append).toHaveBeenCalledWith(7, "models_cooling", expect.objectContaining({ waitMs: 20 * 60_000 }));
    expect(res.ok).toBe(true);
    expect(res.model).toBe("A");
    expect(started).toEqual(["A", "B", "A"]);
  });

  it("does not wait when waitForCooldown is false", async () => {
    const { runner, started, sleep } = makeRunner({ A: [stallJson] });
    await runner(req(["A"]));
    const res = await runner({ ...req(["A"]), waitForCooldown: false });
    expect(res).toMatchObject({ ok: false, error: "all models are cooling down", attempts: [] });
    expect(sleep).not.toHaveBeenCalled();
    expect(started).toEqual(["A"]);
  });

  it("follows the wait the provider asks for", async () => {
    const quota = (wait: string) => JSON.stringify({ outcome: { status: "failed" }, exit_code: 1, error: `RESOURCE_EXHAUSTED: Please retry in ${wait}.` });
    const { runner, started, advance } = makeRunner({ minute: [quota("59.3s"), okJson], day: [quota("12h46m59.7s"), okJson], C: [okJson] });
    await runner(req(["minute", "day", "C"]));
    advance(61_000);
    expect((await runner(req(["day", "minute", "C"]))).model).toBe("minute");
    advance(60 * 60_000);
    expect((await runner(req(["day", "C"]))).model).toBe("C");
    expect(started.filter((m) => m === "day")).toHaveLength(1);
  });

  it("never sleeps longer than one normal cooldown", async () => {
    const dayLimit = '{"outcome":{"status":"failed"},"exit_code":1,"error":"quota: retry in 12h0m0s"}';
    const { runner, sleep } = makeRunner({ A: [dayLimit, okJson] });
    await runner(req(["A"]));
    await runner(req(["A"]));
    expect(sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0)).toBe(30 * 60_000);
  });

  it("logs every attempt with its model and error", async () => {
    const append = vi.fn(async () => ({}));
    const { runner } = makeRunner({ A: [hardFailJson], B: [okJson] }, { log: { append, lastCycle: 4 } });
    await runner(req(["A", "B"]));
    expect(append).toHaveBeenCalledWith(4, "model_attempt", expect.objectContaining({ label: "saboteur", model: "A", ok: false, error: "400 Bad Request: invalid tool call" }));
    expect(append).toHaveBeenCalledWith(4, "model_attempt", expect.objectContaining({ model: "B", ok: true }));
  });

  it("a stop request ends the wait and starts no model", async () => {
    let stopped = false;
    const { runner, started, sleep } = makeRunner({ A: [stallJson] }, { shouldStop: () => stopped });
    await runner(req(["A"]));
    sleep.mockImplementation(async () => { stopped = true; });
    const res = await runner(req(["A"]));
    expect(res).toMatchObject({ ok: false, error: "stopped while waiting for a model" });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(started).toEqual(["A"]);
  });

  describe("when our own connection drops", () => {
    const dropJson = '{"outcome":{"status":"failed"},"exit_code":75,"error":"Couldn\'t reach the provider after retrying: dns error: failed to lookup address information: Try again"}';
    const slept = (sleep: ReturnType<typeof makeRunner>["sleep"]) => sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0);

    it("asks the same model again after a minute and keeps using it", async () => {
      const { runner, started, sleep } = makeRunner({ A: [dropJson, okJson], B: [okJson] });
      const beforeRetry = vi.fn(async () => {});
      const res = await runner({ ...req(["A", "B"]), beforeRetry });
      expect(res).toMatchObject({ ok: true, model: "A" });
      expect(slept(sleep)).toBe(60_000);
      expect(beforeRetry).toHaveBeenCalledTimes(1);
      await runner(req(["A", "B"]));
      expect(started).toEqual(["A", "A", "A"]);
    });

    it("moves on after two more tries, and skips the model for one minute only", async () => {
      const { runner, started, advance } = makeRunner({ A: [dropJson, dropJson, dropJson, okJson], B: [okJson] });
      expect((await runner(req(["A", "B"]))).model).toBe("B");
      expect(started).toEqual(["A", "A", "A", "B"]);
      expect((await runner(req(["A", "B"]))).model).toBe("B");
      advance(60_000);
      expect((await runner(req(["A", "B"]))).model).toBe("A");
    });

    it("limits the extra tries per request, not per model", async () => {
      const { runner, started, sleep } = makeRunner({ A: [dropJson], B: [dropJson] });
      const res = await runner(req(["A", "B"]));
      expect(res.ok).toBe(false);
      expect(started).toEqual(["A", "A", "A", "B"]);
      expect(slept(sleep)).toBe(120_000);
    });

    it("a stop request ends the wait and starts no model", async () => {
      let stopped = false;
      const { runner, started, sleep } = makeRunner({ A: [dropJson] }, { shouldStop: () => stopped });
      sleep.mockImplementation(async () => { stopped = true; });
      expect(await runner(req(["A"]))).toMatchObject({ ok: false, error: "stopped while waiting for a model" });
      expect(started).toEqual(["A"]);
    });
  });

  it("records every model it asks as a step", async () => {
    const spans: unknown[] = [];
    const tracer = { span: async (to: string, what: string, work: () => Promise<never>, outcome: (r: never) => unknown) => { const r = await work(); spans.push([to, what, outcome(r)]); return r; } };
    const { supervisor } = fakeSupervisor({ "nvidia:q/a": [stallJson], "google:b": [okJson] });
    vi.mocked(supervisor.start).mockImplementation((async (spec: { profile: { args: string[] } }) => ({ id: spec.profile.args[spec.profile.args.indexOf("--build-base-model") + 1] })) as never);
    vi.mocked(supervisor.wait).mockImplementation((async (id: string) => ({ result: { stdout: id === "b" ? okJson : stallJson } })) as never);
    const runner = createOmegaTirionRunner({ bin: "tirion", supervisor, sandbox: {} as unknown as LocalSandbox, runId: "r", tracer: tracer as never });
    expect((await runner(req(["nvidia:q/a", "google:b"]))).ok).toBe(true);
    expect(spans).toEqual([
      ["nvidia", "ask a", { ok: false, note: "too slow, stopped at the time limit" }],
      ["gemini", "ask b", { ok: true }],
    ]);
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
