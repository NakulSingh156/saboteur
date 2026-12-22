import { TirionRunner, TirionResult } from "../tirion.js";
import { Git } from "../git.js";
import { Config } from "../config.js";
import { Memory } from "../memory.js";
import { checkMutantDiff, findDuplicate, mutantId } from "../guards.js";
import { loadProvedDiffs, ProvedDiff } from "../proved.js";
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
    prompt += `\n\nThese blind spots were already found and now have tests. Do not repeat them; find a different bug:\n`;
    for (const s of survivedBefore) {
      prompt += `- ${s}\n`;
    }
  }

  return prompt;
}

export async function plantMutant(
  deps: { tirion: TirionRunner; git: Git; cfg: Config; worktree: string; provedDiffs?: () => Promise<ProvedDiff[]> },
  target: Target,
  memory: Memory
): Promise<Mutant | { rejected: string; costUsd: number | null }> {
  if (target.kind === "synthetic") {
    const avoid = recentPatterns(memory, "killed", 5);
    const survivedBefore = recentPatterns(memory, "proved", 5);
    const prompt = saboteurPrompt(target, avoid, survivedBefore);

    // Try models in order, skipping failed ones on empty diff
    const models = deps.cfg.models.saboteur;
    for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
      const modelChain = models.slice(modelIndex);
      
      const result: TirionResult = await deps.tirion({
        prompt,
        cwd: deps.worktree,
        mode: "build",
        models: modelChain,
        timeoutS: deps.cfg.saboteurTimeoutS ?? deps.cfg.tirionTimeoutS,
        label: `saboteur-${target.file}`,
      });

      if (!result.ok) {
        await deps.git.resetHard(deps.worktree);
        // If this was the last model, return the failure
        if (modelIndex === models.length - 1) {
          return { rejected: `tirion failed: ${result.error ?? `exit ${result.exitCode}`}`, costUsd: result.costUsd };
        }
        // Otherwise continue to next model
        continue;
      }

      const diff = await deps.git.diff(deps.worktree);
      
      // If diff is empty, try next model
      if (!diff.trim()) {
        await deps.git.resetHard(deps.worktree);
        if (modelIndex === models.length - 1) {
          return { rejected: "empty diff after all models", costUsd: result.costUsd };
        }
        continue;
      }

      const check = checkMutantDiff(diff, deps.cfg.targetSrcGlob);
      if (!check.ok) {
        await deps.git.resetHard(deps.worktree);
        return { rejected: check.reason ?? "diff check failed", costUsd: result.costUsd };
      }

      const dupOf = findDuplicate(diff, await provedSoFar(deps));
      if (dupOf) {
        await deps.git.resetHard(deps.worktree);
        return { rejected: `duplicate of proved mutant ${dupOf}`, costUsd: result.costUsd };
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
    }
    
    return { rejected: "all models exhausted", costUsd: null };
  } else if (target.kind === "resurrection") {
    if (!target.commit) {
      return { rejected: "resurrection target missing commit", costUsd: null };
    }

    const patch = await deps.git.showPatch(target.commit.sha, deps.cfg.targetSrcGlob);
    const applied = await deps.git.applyPatch(deps.worktree, patch, true);
    if (!applied) {
      await deps.git.resetHard(deps.worktree);
      // Add to deadCommits so we don't retry this commit
      if (!memory.deadCommits) memory.deadCommits = [];
      memory.deadCommits.push(target.commit.sha);
      return { rejected: "resurrection patch apply failed", costUsd: null };
    }

    const diff = await deps.git.diff(deps.worktree);
    const check = checkMutantDiff(diff, deps.cfg.targetSrcGlob);
    if (!check.ok) {
      await deps.git.resetHard(deps.worktree);
      // Add to deadCommits so we don't retry this commit
      if (!memory.deadCommits) memory.deadCommits = [];
      memory.deadCommits.push(target.commit.sha);
      return { rejected: check.reason ?? "diff check failed", costUsd: null };
    }

    const dupOf = findDuplicate(diff, await provedSoFar(deps));
    if (dupOf) {
      await deps.git.resetHard(deps.worktree);
      // "resurrection" in the reason makes the loop mark this commit dead
      return { rejected: `resurrection duplicates proved mutant ${dupOf}`, costUsd: null };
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

function provedSoFar(deps: { cfg: Config; provedDiffs?: () => Promise<ProvedDiff[]> }): Promise<ProvedDiff[]> {
  return deps.provedDiffs ? deps.provedDiffs() : loadProvedDiffs(deps.cfg.runsDir);
}
