import { modelPart, type Tracer } from "./trace.js";
import { SubagentSupervisor, type Sandbox } from "@future-agi/omega-core";
import type { RunLog } from "./runlog.js";

export interface TirionRequest {
  prompt: string;
  cwd: string;
  mode: "build" | "ask";
  models: string[];
  timeoutS: number;
  label: string;
  /** False: fail at once when every model is cooling down. Default true. */
  waitForCooldown?: boolean;
  /** Called before the next model is tried, to clear what the failed one left behind. */
  beforeRetry?: () => Promise<void>;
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

/** How long the provider asks us to wait, e.g. "Please retry in 12h46m59.79s." Null when it doesn't say. */
export function retryAfterMs(error?: string): number | null {
  const match = /retry in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i.exec(error ?? "");
  if (!match) return null;
  const [h, m, sec] = match.slice(1).map((v) => Number(v ?? 0));
  const ms = ((h * 60 + m) * 60 + sec) * 1000;
  return ms > 0 ? ms : null;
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

/**
 * Our own connection dropped (e.g. a failed DNS lookup). That says nothing
 * about the model, so it is asked again shortly instead of being skipped.
 */
export function isConnectionDrop(error?: string): boolean {
  return /couldn't reach the provider|dns error/i.test(error ?? "");
}

/** Why a model call failed, in a few plain words. */
export function failureReason(exitCode: number, error?: string): string {
  if (isConnectionDrop(error)) return "connection dropped";
  if (/quota|resource_exhausted|429/i.test(error ?? "")) return "out of quota";
  if (exitCode === 143 || /time limit|timed out/i.test(error ?? "")) return "too slow, stopped at the time limit";
  return error ?? `exit ${exitCode}`;
}

const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000;
const MIN_COOLDOWN_MS = 60 * 1000;
const WAIT_SLICE_MS = 5000;
const DROP_WAIT_MS = 60 * 1000;
// Per request, so a longer outage can't hold up one cycle for long.
const MAX_DROP_RETRIES = 2;

function totalCost(attempts: TirionAttempt[]): number | null {
  return attempts.reduce((sum, a) => {
    if (a.costUsd !== null && a.costUsd !== undefined) return sum! + a.costUsd;
    return sum;
  }, 0 as number | null);
}

export interface TirionRunnerOpts {
  bin: string;
  supervisor: SubagentSupervisor;
  sandbox: Sandbox;
  runId: string;
  log?: Pick<RunLog, 'append' | 'lastCycle'>;
  /** How long a model that stalled is skipped when the provider doesn't say. Default 30 minutes. */
  cooldownMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Records every model call as a step for the live view. */
  tracer?: Tracer;
  /** True once the night is asked to stop: ends a wait and starts no further model. */
  shouldStop?: () => boolean;
}

export function createOmegaTirionRunner(opts: TirionRunnerOpts): TirionRunner {
  const cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // model -> time until which it is skipped; lives for the whole night
  const coolingUntil = new Map<string, number>();

  const log = (type: "models_cooling" | "model_attempt", data: Record<string, unknown>) =>
    opts.log?.append(opts.log.lastCycle, type, data);

  // Sleeps in slices, so a stop request ends the wait.
  async function pause(ms: number): Promise<void> {
    for (let left = ms; left > 0 && !opts.shouldStop?.(); left -= WAIT_SLICE_MS) {
      await sleep(Math.min(left, WAIT_SLICE_MS));
    }
  }

  // The models to try for one request, in order. Cooling models are skipped;
  // if all of them are cooling, wait for the first one to come back.
  async function modelsToTry(models: string[], waitForCooldown: boolean): Promise<string[]> {
    const t = now();
    const ready = models.filter((m) => (coolingUntil.get(m) ?? 0) <= t);
    if (ready.length > 0 || models.length === 0 || !waitForCooldown) return ready;
    const earliest = models.reduce((a, b) => (coolingUntil.get(a)! <= coolingUntil.get(b)! ? a : b), models[0]);
    // Never sleep past one normal cooldown, even if the provider asked for hours.
    const waitMs = Math.min(coolingUntil.get(earliest)! - t, cooldownMs);
    await log("models_cooling", { waitMs, models });
    await pause(waitMs);
    return [earliest];
  }

  return async (req: TirionRequest) => {
    const attempts: TirionAttempt[] = [];
    const failed = (error?: string, last?: Partial<TirionResult>): TirionResult => ({
      text: "",
      exitCode: -1,
      ...last,
      ok: false,
      error,
      costUsd: totalCost(attempts),
      attempts,
    });

    const targets = await modelsToTry(req.models, req.waitForCooldown ?? true);
    let lastResult = failed(targets.length === 0 ? "all models are cooling down" : undefined);

    const queue = [...targets];
    let dropRetries = 0;
    for (let model = queue.shift(); model !== undefined; model = queue.shift()) {
      if (opts.shouldStop?.()) return failed("stopped while waiting for a model");
      if (attempts.length > 0) await req.beforeRetry?.();

      const start = now();
      const spec = model;
      const callModel = async () => {
        const rec = await opts.supervisor.start({
          task: req.label,
          profile: {
            id: "tirion-" + req.label,
            name: req.label,
            runtime: "code-agent",
            command: opts.bin,
            args: tirionArgs(req, spec),
            timeoutMs: (req.timeoutS + 60) * 1000,
          },
          sandbox: opts.sandbox,
          parent: { runId: opts.runId },
          cwd: req.cwd,
          timeoutMs: (req.timeoutS + 60) * 1000,
        });
        const done = await opts.supervisor.wait(rec.id);
        return parseResultJson(done.result?.stdout ?? "");
      };
      const parsed = opts.tracer
        ? await opts.tracer.span(modelPart(spec), `ask ${spec.split(/[:/]/).pop()}`, callModel, (p) =>
            p.ok ? { ok: true } : { ok: false, note: failureReason(p.exitCode, p.error) })
        : await callModel();

      const attempt: TirionAttempt = {
        model,
        exitCode: parsed.exitCode,
        error: parsed.error,
        costUsd: parsed.costUsd,
      };
      attempts.push(attempt);
      await log("model_attempt", {
        label: req.label,
        model,
        ok: parsed.ok,
        exitCode: parsed.exitCode,
        ...(parsed.error ? { error: String(parsed.error).slice(0, 300) } : {}),
        costUsd: parsed.costUsd,
        durationMs: now() - start,
      });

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

      if (isConnectionDrop(parsed.error)) {
        if (dropRetries < MAX_DROP_RETRIES) {
          dropRetries++;
          queue.unshift(model);
          await pause(DROP_WAIT_MS);
        } else {
          coolingUntil.set(model, now() + MIN_COOLDOWN_MS);
        }
      } else if (isStall(parsed.exitCode, parsed.error)) {
        coolingUntil.set(model, now() + Math.max(retryAfterMs(parsed.error) ?? cooldownMs, MIN_COOLDOWN_MS));
      }
      lastResult = failed(parsed.error, { text: parsed.text, exitCode: parsed.exitCode, sessionId: parsed.sessionId });
    }
    return lastResult;
  };
}
