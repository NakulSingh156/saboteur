import { SubagentSupervisor, type Sandbox } from "@future-agi/omega-core";
import type { RunLog } from "./runlog.js";

export interface TirionRequest {
  prompt: string;
  cwd: string;
  mode: "build" | "ask";
  models: string[];
  timeoutS: number;
  label: string;
}

export interface TirionAttempt {
  model: string;
  exitCode: number;
  error?: string;
  costUsd?: number | null;
}

export interface TirionResult {
  ok: boolean;
  model?: string;
  text: string;
  costUsd: number | null;
  exitCode: number;
  sessionId?: string;
  error?: string;
  attempts: TirionAttempt[];
}

export type TirionRunner = (req: TirionRequest) => Promise<TirionResult>;

export interface ModelSpec {
  provider: string;
  model: string;
}

export function parseModelSpec(spec: string): ModelSpec {
  const idx = spec.indexOf(':');
  if (idx === -1) {
    return { provider: 'google', model: spec };
  }
  return { provider: spec.slice(0, idx), model: spec.slice(idx + 1) };
}

export function parseResultJson(stdout: string): {
  ok: boolean;
  text: string;
  costUsd: number | null;
  sessionId?: string;
  error?: string;
  exitCode: number;
} {
  try {
    const data = JSON.parse(stdout.trim());
    const ok = data.outcome?.status === "completed";
    const text = data.final_text ?? "";
    const costUsd =
      data.usage?.session?.estimated_usd_micros !== undefined &&
      data.usage?.session?.estimated_usd_micros !== null
        ? data.usage.session.estimated_usd_micros / 1e6
        : null;
    const exitCode = data.exit_code ?? -1;
    const sessionId = data.session_id;
    const error = data.error;
    return { ok, text, costUsd, sessionId, error, exitCode };
  } catch (e) {
    return {
      ok: false,
      text: "",
      costUsd: null,
      exitCode: -1,
      error: `could not parse tirion result-json: ${(e as Error).message}`,
    };
  }
}

export function isRetryable(exitCode: number, error?: string): boolean {
  if (exitCode === 75 || exitCode === 143) return true;
  if (exitCode === -1 && !error) return true;
  if (!error) return false;
  const lowerError = error.toLowerCase();
  return (
    lowerError.includes("high demand") ||
    lowerError.includes("503") ||
    lowerError.includes("unavailable") ||
    lowerError.includes("429") ||
    lowerError.includes("resource_exhausted") ||
    lowerError.includes("quota") ||
    lowerError.includes("timed out") ||
    lowerError.includes("time limit") ||
    lowerError.includes("stream reconnect") ||
    lowerError.includes("connection") ||
    lowerError.includes("410") ||
    lowerError.includes("404 not found") ||
    lowerError.includes("max_wait")
  );
}

export function tirionArgs(req: TirionRequest, spec: string): string[] {
  const { provider, model } = parseModelSpec(spec);
  return [
    "--prompt",
    req.prompt,
    "--mode",
    req.mode,
    "--build-provider-profile",
    provider,
    "--build-base-model",
    model,
    "--in-process",
    "--format",
    "result-json",
    "--timeout",
    String(req.timeoutS),
    "--prompt-permission-mode",
    "allow-and-record",
    "--access",
    "workspace",
    "-C",
    req.cwd,
  ];
}

const STALL_PATTERNS = [
  "time limit",
  "timed out",
  "stream reconnect",
  "429",
  "quota",
  "resource_exhausted",
  "503",
  "unavailable",
  "high demand",
];

/**
 * A stall is a failure that says the provider is slow, overloaded or out of
 * quota right now, as opposed to a problem with the request itself. A model
 * that stalls is skipped for a while (see createOmegaTirionRunner).
 */
export function isStall(exitCode: number, error?: string): boolean {
  if (exitCode === 143 || exitCode === 75) return true;
  if (!error) return false;
  const lowerError = error.toLowerCase();
  return STALL_PATTERNS.some((p) => lowerError.includes(p));
}

const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000;

function totalCost(attempts: TirionAttempt[]): number | null {
  return attempts.reduce((sum, a) => {
    if (a.costUsd !== null && a.costUsd !== undefined) return sum! + a.costUsd;
    return sum;
  }, 0 as number | null);
}

export function createOmegaTirionRunner(opts: {
  bin: string;
  supervisor: SubagentSupervisor;
  sandbox: Sandbox;
  runId: string;
  log?: RunLog;
  /** How long a model that stalled is skipped. Default 30 minutes. */
  cooldownMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): TirionRunner {
  const cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // model -> time until which it is skipped; lives for the whole night
  const coolingUntil = new Map<string, number>();

  // The models to try for one request, in order. Cooling models are skipped;
  // if all of them are cooling, wait for the first one to come back.
  async function modelsToTry(models: string[]): Promise<string[]> {
    const t = now();
    const ready = models.filter((m) => (coolingUntil.get(m) ?? 0) <= t);
    if (ready.length > 0 || models.length === 0) return ready;
    const earliest = models.reduce((a, b) => (coolingUntil.get(a)! <= coolingUntil.get(b)! ? a : b), models[0]);
    const waitMs = coolingUntil.get(earliest)! - t;
    await opts.log?.append(0, "models_cooling", { waitMs, models });
    await sleep(waitMs);
    return [earliest];
  }

  return async (req: TirionRequest) => {
    const attempts: TirionAttempt[] = [];
    let lastResult: TirionResult = {
      ok: false,
      text: "",
      costUsd: null,
      exitCode: -1,
      attempts,
    };

    for (const model of await modelsToTry(req.models)) {
      const rec = await opts.supervisor.start({
        task: req.label,
        profile: {
          id: "tirion-" + req.label,
          name: req.label,
          runtime: "code-agent",
          command: opts.bin,
          args: tirionArgs(req, model),
          timeoutMs: (req.timeoutS + 60) * 1000,
        },
        sandbox: opts.sandbox,
        parent: { runId: opts.runId },
        cwd: req.cwd,
        timeoutMs: (req.timeoutS + 60) * 1000,
      });

      const done = await opts.supervisor.wait(rec.id);
      const stdout = done.result?.stdout ?? "";
      const parsed = parseResultJson(stdout);

      const attempt: TirionAttempt = {
        model,
        exitCode: parsed.exitCode,
        error: parsed.error,
        costUsd: parsed.costUsd,
      };
      attempts.push(attempt);

      if (parsed.ok) {
        coolingUntil.delete(model);
        return {
          ok: true,
          model,
          text: parsed.text,
          costUsd: totalCost(attempts),
          exitCode: parsed.exitCode,
          sessionId: parsed.sessionId,
          attempts,
        };
      }

      if (isStall(parsed.exitCode, parsed.error)) {
        coolingUntil.set(model, now() + cooldownMs);
      }

      if (!isRetryable(parsed.exitCode, parsed.error)) {
        return {
          ok: false,
          text: parsed.text,
          costUsd: totalCost(attempts),
          exitCode: parsed.exitCode,
          sessionId: parsed.sessionId,
          error: parsed.error,
          attempts,
        };
      }
      lastResult = { ...parsed, attempts };
    }
    return lastResult;
  };
}
