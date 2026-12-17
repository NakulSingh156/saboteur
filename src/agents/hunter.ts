import { Mutant } from "./saboteur.js";
import { TirionRunner } from "../tirion.js";
import { Git } from "../git.js";
import { Exec } from "../exec.js";
import { Config } from "../config.js";

export function hunterPrompt(m: Mutant, testPath: string, previousFailure?: string): string {
  return `Here is a bug someone could introduce in ${m.file}:\n\`\`\`diff\n${m.diff}\n\`\`\`\nBUG: ${m.description}\nWrite ONE new vitest file at ${testPath} that passes on the current code and would fail if this bug were introduced. Test behaviour through the public API (import from '../../src'). No snapshots, no changes to any other file. ${previousFailure ? "Your previous test did not work: " + previousFailure : ""}`;
}

export async function hunt(
  deps: { tirion: TirionRunner; git: Git; exec: Exec; cfg: Config; worktree: string },
  m: Mutant,
  attempt: number,
  previousFailure?: string
): Promise<{ testPath: string; code: string; costUsd: number | null } | { error: string; costUsd: number | null }> {
  const testPath = `test/saboteur/${m.id}.test.ts`;
  const prompt = hunterPrompt(m, testPath, previousFailure);
  
  const result = await deps.tirion({
    prompt,
    cwd: deps.worktree,
    mode: "build",
    models: deps.cfg.models.hunter,
    timeoutS: deps.cfg.tirionTimeoutS,
    label: `hunter-${m.id}-${attempt}`
  });

  if (!result.ok) {
    return { error: result.error || "Tirion failed", costUsd: result.costUsd };
  }

  // TODO: Read file, checkHunterTest, verify only one file created.
  return { testPath, code: result.text, costUsd: result.costUsd };
}
