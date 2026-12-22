import process from 'node:process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface Config {
  targetRepo: string;
  targetSrcGlob: string;
  targetTestCmd: string[];
  targetFormatCmd?: string[];
  targetBaseBranch: string;
  sonarUrl: string;
  sonarProject?: string;
  sonarToken?: string;
  models: { saboteur: string[]; hunter: string[] };
  maxRunUsd: number;
  maxCycles: number;
  maxHours: number;
  hunterAttempts: number;
  tirionBin: string;
  tirionTimeoutS: number;
  /** Tirion timeout for the Saboteur; defaults to tirionTimeoutS. */
  saboteurTimeoutS?: number;
  publish: boolean;
  targetPrRepo?: string;
  runsDir: string;
  stateDir: string;
  strykerCmd?: string[];
}

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined>, cwd: string): Config {
  const targetRepo = env['TARGET_REPO'];
  if (!targetRepo) throw new ConfigError('TARGET_REPO is required');
  const absTargetRepo = resolve(cwd, targetRepo);

  const getNum = (key: string, def: number): number => {
    const val = env[key];
    if (val === undefined) return def;
    const n = parseFloat(val);
    if (isNaN(n) || n <= 0) throw new ConfigError(`${key} must be a positive number`);
    return n;
  };

  const targetPrRepo = env['TARGET_PR_REPO'];
  const publish = env['PUBLISH'] === '1';
  if (publish && !targetPrRepo) {
    throw new ConfigError('TARGET_PR_REPO is required when PUBLISH is set');
  }

  return {
    targetRepo: absTargetRepo,
    targetSrcGlob: env['TARGET_SRC_DIR'] || 'src',
    targetTestCmd: env['TARGET_TEST_CMD'] ? JSON.parse(env['TARGET_TEST_CMD']) : ['npx', 'vitest', 'run', '--reporter=dot'],
    targetFormatCmd: formatCmd(env['TARGET_FORMAT_CMD'], absTargetRepo),
    targetBaseBranch: env['TARGET_BASE_BRANCH'] || 'main',
    sonarUrl: env['SONAR_URL'] || 'https://sonarcloud.io',
    sonarProject: env['SONAR_TARGET_PROJECT'],
    sonarToken: env['SONAR_TOKEN'],
    models: {
      saboteur: env['SABOTEUR_MODELS']?.split(',') || ['nvidia:qwen/qwen4-35b-a3b', 'nvidia:minimaxai/minimax-m3.1-flash', 'google:gemini-3.1-flash-lite', 'google:gemini-3.5-flash-lite'],
      hunter: env['HUNTER_MODELS']?.split(',') || ['nvidia:qwen/qwen4-35b-a3b', 'nvidia:moonshotai/kimi-k3.1-pro', 'google:gemini-3.1-flash-lite', 'google:gemini-3.5-flash-lite'],
    },
    maxRunUsd: getNum('MAX_RUN_USD', 2),
    maxCycles: getNum('MAX_CYCLES', 50),
    maxHours: getNum('MAX_HOURS', 8),
    hunterAttempts: getNum('HUNTER_ATTEMPTS', 2),
    tirionBin: env['TIRION_BIN'] || 'tirion',
    tirionTimeoutS: getNum('TIRION_TIMEOUT_S', 420),
    saboteurTimeoutS: getNum('SABOTEUR_TIMEOUT_S', getNum('TIRION_TIMEOUT_S', 420)),
    publish,
    targetPrRepo,
    runsDir: resolve(cwd, env['RUNS_DIR'] || 'runs'),
    stateDir: resolve(cwd, env['STATE_DIR'] || 'state'),
    strykerCmd: env['STRYKER_CMD']
      ? JSON.parse(env['STRYKER_CMD'])
      : [resolve(cwd, 'node_modules/.bin/stryker'), 'run'],
  };
}

const PRETTIER_BIN = 'node_modules/.bin/prettier';

/**
 * TARGET_FORMAT_CMD wins when set; an empty value or [] turns formatting off.
 * Unset: use the target's own Prettier if it has one, so published tests
 * match the target's lint (GitHub issue #21). The path is relative to the
 * worktree, which links the target's node_modules.
 */
function formatCmd(raw: string | undefined, targetRepo: string): string[] | undefined {
  if (raw !== undefined) {
    const trimmed = raw.trim();
    if (trimmed === '') return undefined;
    const parsed = JSON.parse(trimmed) as string[];
    return parsed.length > 0 ? parsed : undefined;
  }
  return existsSync(join(targetRepo, PRETTIER_BIN)) ? [PRETTIER_BIN, '--write'] : undefined;
}
