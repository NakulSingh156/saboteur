import { Mutant } from "./saboteur.js";
import { TirionRunner } from "../tirion.js";
import { Git } from "../git.js";
import { Exec } from "../exec.js";
import { Config } from "../config.js";
import { checkHunterTest } from "../guards.js";
import { readFile } from "node:fs/promises";

export function hunterPrompt(m: Mutant, testPath: string, previousFailure?: string): string {
  return `Here is a bug someone could introduce in ${m.file}:

\`\`\`diff
${m.diff}
\`\`\`
BUG: ${m.description}
Write ONE new vitest file at ${testPath} that passes on the current code and would fail if this bug were introduced. Test behaviour through the public API (import from '../../src'). No snapshots, no changes to any other file, no git commits. Do not mention the bug, mutation, mutant or saboteur in test names or comments; name tests after the behaviour they check; keep comments to a minimum. ${previousFailure ? "Your previous test did not work: " + previousFailure : ""}`;
}

export async function hunt(
  deps: {
    tirion: TirionRunner;
    git: Git;
    exec: Exec;
    cfg: Config;
    worktree: string;
    readFile?: (path: string) => Promise<string>;
  },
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
    label: `hunter-${m.id}-${attempt}`,
    beforeRetry: () => deps.git.resetHard(deps.worktree)
  });

  if (!result.ok) {
    await deps.git.resetHard(deps.worktree);
    return { error: result.error || "Tirion failed", costUsd: result.costUsd };
  }

  await deps.git.uncommit(deps.worktree);

  const readFileFn = deps.readFile ?? ((path: string) => readFile(path, "utf-8"));
  let code: string;
  try {
    code = await readFileFn(`${deps.worktree}/${testPath}`);
  } catch {
    await deps.git.resetHard(deps.worktree);
    return { error: "Test file not created", costUsd: result.costUsd };
  }

  const check = checkHunterTest(code, "src");
  if (!check.ok) {
    await deps.git.resetHard(deps.worktree);
    return { error: `Hunter test validation failed: ${check.reason}`, costUsd: result.costUsd };
  }

  // Check git status - only the new test file should exist
  const status = await deps.exec("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: deps.worktree });
  if (status.code !== 0) {
    await deps.git.resetHard(deps.worktree);
    return { error: "Git status failed", costUsd: result.costUsd };
  }

  const lines = status.stdout
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);

  for (const line of lines) {
    if (line !== `?? ${testPath}`) {
      await deps.git.resetHard(deps.worktree);
      return { error: `Expected only ${testPath} to be created, got: ${line}`, costUsd: result.costUsd };
    }
  }

  if (lines.length === 0) {
    await deps.git.resetHard(deps.worktree);
    return { error: `Expected ${testPath} to be created, but no changes found`, costUsd: result.costUsd };
  }

  return { testPath, code, costUsd: result.costUsd };
}