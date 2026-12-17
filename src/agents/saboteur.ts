import { TirionRunner, TirionResult } from "../tirion.js";
import { Git } from "../git.js";
import { Config } from "../config.js";
import { Memory } from "../memory.js";
import { checkMutantDiff, mutantId } from "../guards.js";
import { Target } from "./scout.js";

export interface Mutant {
  id: string;
  file: string;
  kind: "synthetic" | "resurrection";
  diff: string;
  description: string;
  commit?: string;
  costUsd: number | null;
}

export function saboteurPrompt(target: Target, avoid: string[], survivedBefore: string[]): string {
  let prompt = `Change exactly ONE small thing in \`<file>\` to introduce a realistic, subtle behavioural bug a real developer could make (off-by-one, wrong comparison, missed edge case, wrong default, swapped condition, dropped encoding step). Do not touch any other file, do not touch tests, do not add comments that reveal the bug, keep it compiling. End the answer with one line \`BUG: <one sentence>\`.\n`;
  prompt = prompt.replace("<file>", target.file);

  if (avoid.length > 0) {
    prompt += `\n\nAvoid these patterns (already tried):\n`;
    for (const a of avoid) {
      prompt += `- ${a}\n`;
    }
  }

  if (survivedBefore.length > 0) {
    prompt += `\n\nExplore similar blind spots (these survived before):\n`;
    for (const s of survivedBefore) {
      prompt += `- ${s}\n`;
    }
  }

  return prompt;
}

export async function plantMutant(
  deps: { tirion: TirionRunner; git: Git; cfg: Config; worktree: string },
  target: Target,
  memory: Memory
): Promise<Mutant | { rejected: string; costUsd: number | null }> {
  if (target.kind === "synthetic") {
    const avoid = recentPatterns(memory, "killed", 5);
    const survivedBefore = recentPatterns(memory, "proved", 5);
    const prompt = saboteurPrompt(target, avoid, survivedBefore);

    const result: TirionResult = await deps.tirion({
      prompt,
      cwd: deps.worktree,
      mode: "build",
      models: deps.cfg.models.saboteur,
      timeoutS: deps.cfg.tirionTimeoutS,
      label: `saboteur-${target.file}`,
    });

    if (!result.ok) {
      await deps.git.resetHard(deps.worktree);
      return { rejected: `tirion failed: ${result.error ?? `exit ${result.exitCode}`}`, costUsd: result.costUsd };
    }

    const diff = await deps.git.diff(deps.worktree);
    const check = checkMutantDiff(diff, deps.cfg.targetSrcGlob);
    if (!check.ok) {
      await deps.git.resetHard(deps.worktree);
      return { rejected: check.reason ?? "diff check failed", costUsd: result.costUsd };
    }

    const bugMatch = result.text.match(/BUG:\s*(.+)/);
    if (!bugMatch) {
      await deps.git.resetHard(deps.worktree);
      return { rejected: "missing BUG: line", costUsd: result.costUsd };
    }
    const description = bugMatch[1].trim();
    const id = mutantId(target.file, diff);

    return {
      id,
      file: target.file,
      kind: "synthetic",
      diff,
      description,
      costUsd: result.costUsd,
    };
  } else if (target.kind === "resurrection") {
    if (!target.commit) {
      return { rejected: "resurrection target missing commit", costUsd: null };
    }

    const patch = await deps.git.showPatch(target.commit.sha, deps.cfg.targetSrcGlob);
    const applied = await deps.git.applyPatch(deps.worktree, patch, true);
    if (!applied) {
      await deps.git.resetHard(deps.worktree);
      return { rejected: "resurrection patch apply failed", costUsd: null };
    }

    const diff = await deps.git.diff(deps.worktree);
    const check = checkMutantDiff(diff, deps.cfg.targetSrcGlob);
    if (!check.ok) {
      await deps.git.resetHard(deps.worktree);
      return { rejected: check.reason ?? "diff check failed", costUsd: null };
    }

    const description = `resurrected: ${target.commit.subject}`;
    const id = mutantId(target.file, diff);

    return {
      id,
      file: target.file,
      kind: "resurrection",
      diff,
      description,
      commit: target.commit.sha,
      costUsd: null,
    };
  }

  return { rejected: `unknown target kind`, costUsd: null };
}

function recentPatterns(m: Memory, outcome: string, n: number): string[] {
  return m.patterns
    .filter((p) => p.outcome === outcome)
    .slice(-n)
    .map((p) => p.description);
}