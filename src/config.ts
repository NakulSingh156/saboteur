import process from 'node:process';

export interface Config {
  targetRepo: string;
  targetSrcGlob: string;
  targetTestCmd: string[];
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
  publish: boolean;
  runsDir: string;
  stateDir: string;
}

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined>, cwd: string): Config {
  const targetRepo = env['TARGET_REPO'];
  if (!targetRepo) throw new ConfigError('TARGET_REPO is required');

  const getNum = (key: string, def: number): number => {
    const val = env[key];
    if (val === undefined) return def;
    const n = parseFloat(val);
    if (isNaN(n) || n <= 0) throw new ConfigError(`${key} must be a positive number`);
    return n;
  };

  return {
    targetRepo,
    targetSrcGlob: env['TARGET_SRC_DIR'] || 'src',
    targetTestCmd: env['TARGET_TEST_CMD'] ? JSON.parse(env['TARGET_TEST_CMD']) : ['npx', 'vitest', 'run', '--reporter=dot'],
    targetBaseBranch: env['TARGET_BASE_BRANCH'] || 'main',
    sonarUrl: env['SONAR_URL'] || 'https://sonarcloud.io',
    sonarProject: env['SONAR_TARGET_PROJECT'],
    sonarToken: env['SONAR_TOKEN'],
    models: {
      saboteur: env['SABOTEUR_MODELS']?.split(',') || ['gemini-3.1-flash-lite', 'gemini-3-flash-preview'],
      hunter: env['HUNTER_MODELS']?.split(',') || ['gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'],
    },
    maxRunUsd: getNum('MAX_RUN_USD', 2),
    maxCycles: getNum('MAX_CYCLES', 50),
    maxHours: getNum('MAX_HOURS', 8),
    hunterAttempts: getNum('HUNTER_ATTEMPTS', 2),
    tirionBin: env['TIRION_BIN'] || 'tirion',
    tirionTimeoutS: getNum('TIRION_TIMEOUT_S', 600),
    publish: env['PUBLISH'] === '1',
    runsDir: env['RUNS_DIR'] || `${cwd}/runs`,
    stateDir: env['STATE_DIR'] || `${cwd}/state`,
  };
}
