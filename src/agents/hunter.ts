import { Mutant } from "./saboteur.js";
import { TirionRunner } from "../tirion.js";
import { Git } from "../git.js";
import { Exec } from "../exec.js";
import { Config } from "../config.js";
import { checkHunterTest } from "../guards.js";
import { readFile } from "node:fs/promises";

export function hunterPrompt(m: Mutant, testPath: string, previousFailure?: string): string {
  return `Here is a bug someone could introduce in ${m.file}:\n\n\`\`\`diff\n${m.diff}\n\`\`\`\nBUG: ${m.description}\nWrite ONE new vitest file at ${testPath} that passes on the current code and would fail if this bug were introduced. Test behaviour through the public API (import from '../../src'). No snapshots, no changes to any other file. ${previousFailure ? "Your previous test did not work: " + previousFailure : ""}`;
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
    label: `hunter-${m.id}-${attempt}`
  });

  if (!result.ok) {
    return { error: result.error || "Tirion failed", costUsd: result.costUsd };
  }

  const readFileFn = deps.readFile ?? ((path: string) => readFile(path, "utf-8"));
  let code: string;
  try {
    code = await readFileFn(`${deps.worktree}/${testPath}`);
  } catch {
    return { error: "Test file not created", costUsd: result.costUsd };
  }

  const check = checkHunterTest(code, "src");
  if (!check.ok) {
    await deps.git.resetHard(deps.worktree);
    return { error: `Hunter test validation failed: ${check.reason}`, costUsd: result.costUsd };
  }

  // Check git status - only the new test file should exist
  const status = await deps.exec("git", ["status", "--porcelain"], { cwd: deps.worktree });
  if (status.code !== 0) {
    await deps.git.resetHard(deps.worktree);
    return { error: "Git status failed", costUsd: result.costUsd };
  }

  const untrackedFiles = status.stdout
    .trim()
    .split('\n')
    .filter(line => line.startsWith('??'))
    .map(line => line.substring(3).trim());

  if (untrackedFiles.length !== 1 || untrackedFiles[0] !== testPath) {
    await deps.git.resetHard(deps.worktree);
    return { error: `Expected only ${testPath} to be created, got: ${untrackedFiles.join(', ')}`, costUsd: result.costUsd };
  }

  return { testPath, code, costUsd: result.costUsd };
}