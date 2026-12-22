import { Exec } from "../exec.js";
import { Git } from "../git.js";
import { Config } from "../config.js";
import { Mutant } from "./saboteur.js";

export interface Proof { passesOnMain: boolean; failsOnMutant: boolean; suiteGreenOnMain: boolean; mainOutput: string; mutantOutput: string }

export const PROVER_TIMEOUT_MS = 180000;

export async function prove(deps: { exec: Exec; git: Git; cfg: Config }, mainWt: string, m: Mutant, testPath: string): Promise<Proof> {
  const { exec, git, cfg } = deps;

  // 1. Check if test passes on main
  const res1 = await exec("npx", ["vitest", "run", testPath, "--reporter=dot"], { cwd: mainWt, timeoutMs: PROVER_TIMEOUT_MS });
  const passesOnMain = res1.code === 0 && !res1.timedOut;

  // 2. Apply mutant
  const applied = await git.applyPatch(mainWt, m.diff);
  if (!applied) {
    return { passesOnMain, failsOnMutant: false, suiteGreenOnMain: false, mainOutput: res1.stdout + res1.stderr, mutantOutput: "Failed to apply mutant patch" };
  }

  // 3. Run test on mutant (must fail)
  const res2 = await exec("npx", ["vitest", "run", testPath, "--reporter=dot"], { cwd: mainWt, timeoutMs: PROVER_TIMEOUT_MS });
  const failsOnMutant = res2.code !== 0 || res2.timedOut;

  // 4. Reverse mutant
  const reversed = await git.applyPatch(mainWt, m.diff, true);
  if (!reversed) {
    return { passesOnMain, failsOnMutant, suiteGreenOnMain: false, mainOutput: (res1.stdout + res1.stderr).slice(-3000), mutantOutput: (res2.stdout + res2.stderr).slice(-3000) };
  }

  // 5. Run full suite
  const res3 = await exec(cfg.targetTestCmd[0], cfg.targetTestCmd.slice(1), { cwd: mainWt, timeoutMs: PROVER_TIMEOUT_MS });
  const suiteGreenOnMain = res3.code === 0 && !res3.timedOut;

  return { 
    passesOnMain, 
    failsOnMutant, 
    suiteGreenOnMain, 
    mainOutput: (res1.stdout + res1.stderr).slice(-3000), 
    mutantOutput: (res2.stdout + res2.stderr).slice(-3000) 
  };
}
