import { Git } from "../git.js";
import { TirionRunner } from "../tirion.js";
import { checkMutantDiff, mutantId } from "../guards.js";
import { Memory, recentPatterns } from "../memory.js";

export async function plantMutant(
  file: string,
  worktree: string,
  cfg: any,
  tirion: TirionRunner,
  git: Git,
  memory: Memory
): Promise<string> {
  const avoid = recentPatterns(memory, "killed", 5);
  const survived = recentPatterns(memory, "proved", 5);

  const prompt = `Change exactly ONE small thing in ${file}. 
Bug families: off-by-one, logic inversion, typo in condition, incorrect return value.
FORBIDDEN: Touching tests, revealing comments, revealing logs.
Requirement: Final line must be "BUG: <one sentence>".
${avoid.length > 0 ? `Avoid: ${avoid.join(", ")}` : ""}
${survived.length > 0 ? `Survived: ${survived.join(", ")}` : ""}
`;

  const result = await tirion({
    prompt,
    cwd: worktree,
    mode: "build",
    models: cfg.models.saboteur,
    timeoutS: cfg.tirionTimeoutS,
    label: "saboteur",
  });

  if (!result.ok) throw new Error(`Tirion rejected: ${result.error || result.text}`);

  const diff = await git.diff(worktree);
  const diffCheck = checkMutantDiff(diff, cfg.targetSrcGlob);
  
  if (!diffCheck.ok || !result.text.includes("BUG:")) {
    await git.resetHard(worktree);
    throw new Error(`Invalid mutant: ${!diffCheck.ok ? diffCheck.reason : "missing BUG line"}`);
  }

  return mutantId(file, diff);
}

export async function resurrectMutant(
  sha: string,
  src: string,
  worktree: string,
  git: Git
): Promise<string> {
  const patch = await git.showPatch(sha, src);
  const ok = await git.applyPatch(worktree, patch, true);
  if (!ok) throw new Error("applyPatch failed");
  const diff = await git.diff(worktree);
  return "resurrected: " + "commit subject"; // Simplified as per spec
}
