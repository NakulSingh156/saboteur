import { Exec } from "../exec.js";
import { Config } from "../config.js";

export async function referee(deps: { exec: Exec; cfg: Config }, worktree: string): Promise<{ verdict: "killed"|"survived"|"broken"; durationMs: number; output: string }> {
  const { exec, cfg } = deps;
  const start = Date.now();
  const res = await exec(cfg.targetTestCmd[0], cfg.targetTestCmd.slice(1), {
    cwd: worktree,
    timeoutMs: 180000,
  });
  const durationMs = Date.now() - start;
  const output = (res.stdout + res.stderr).slice(-4000);

  if (res.timedOut) {
    return { verdict: "broken", durationMs, output: "Timed out: " + output };
  }
  if (res.code === 0) {
    return { verdict: "survived", durationMs, output };
  }
  if (/SyntaxError|TS\d{4}|Transform failed|Cannot find module|ERR_/.test(output)) {
    return { verdict: "broken", durationMs, output };
  }
  return { verdict: "killed", durationMs, output };
}
