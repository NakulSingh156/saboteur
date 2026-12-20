import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';
import { Config } from './config.js';
import { Exec, ExecOptions, realExec } from './exec.js';
import { Git } from './git.js';

/**
 * Aggregated mutation-testing result. Counts only cover mutants with a
 * status Stryker reports for: Killed, Timeout, Survived, NoCoverage.
 * CompileError, RuntimeError and Ignored mutants are excluded.
 */
export interface JudgeResult {
  score: number;
  killed: number;
  timeout: number;
  survived: number;
  noCoverage: number;
  total: number;
  files: Record<string, number>;
  testsAdded: number;
  durationMs: number;
}

export interface MutationSummary {
  score: number;
  killed: number;
  timeout: number;
  survived: number;
  noCoverage: number;
  total: number;
  files: Record<string, number>;
}

const COUNTED_STATUSES = new Set(['Killed', 'Timeout', 'Survived', 'NoCoverage']);

const ZERO_SUMMARY: MutationSummary = {
  score: 0,
  killed: 0,
  timeout: 0,
  survived: 0,
  noCoverage: 0,
  total: 0,
  files: {},
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Score a Stryker mutation-testing-report-schema object. Mutants whose
 * status is not one of the four counted statuses are excluded from both
 * the counts and the score. Invalid reports yield a zero summary.
 */
export function summarizeMutationReport(report: unknown): MutationSummary {
  if (!report || typeof report !== 'object') return { ...ZERO_SUMMARY, files: {} };
  const files = (report as { files?: unknown }).files;
  if (!files || typeof files !== 'object') return { ...ZERO_SUMMARY, files: {} };

  let killed = 0;
  let timeout = 0;
  let survived = 0;
  let noCoverage = 0;
  let total = 0;
  const fileScores: Record<string, number> = {};

  for (const [path, value] of Object.entries(files as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const mutants = (value as { mutants?: unknown }).mutants;
    if (!Array.isArray(mutants)) continue;
    let fKilled = 0;
    let fTimeout = 0;
    let fSurvived = 0;
    let fNoCoverage = 0;
    for (const mutant of mutants) {
      if (!mutant || typeof mutant !== 'object') continue;
      const status = (mutant as { status?: unknown }).status;
      if (typeof status !== 'string' || !COUNTED_STATUSES.has(status)) continue;
      switch (status) {
        case 'Killed':
          fKilled++;
          break;
        case 'Timeout':
          fTimeout++;
          break;
        case 'Survived':
          fSurvived++;
          break;
        case 'NoCoverage':
          fNoCoverage++;
          break;
      }
    }
    const fTotal = fKilled + fTimeout + fSurvived + fNoCoverage;
    if (fTotal > 0) {
      fileScores[path] = round2(((fKilled + fTimeout) / fTotal) * 100);
    }
    killed += fKilled;
    timeout += fTimeout;
    survived += fSurvived;
    noCoverage += fNoCoverage;
    total += fTotal;
  }

  const score = total === 0 ? 0 : round2(((killed + timeout) / total) * 100);
  return { score, killed, timeout, survived, noCoverage, total, files: fileScores };
}

export interface JudgeDeps {
  exec?: Exec;
  git?: Git;
  cfg: Config;
  clock?: () => Date;
}

export interface JudgeOptions {
  runId?: string;
  /** Copy the run's proved tests into the judged worktree before running Stryker. */
  withProved?: boolean;
}

function buildStrykerConfig(cfg: Config) {
  return {
    testRunner: 'vitest',
    plugins: ['@stryker-mutator/vitest-runner'],
    mutate: [`${cfg.targetSrcGlob}/**/*.ts`],
    reporters: ['json'],
    jsonReporter: { fileName: 'reports/mutation.json' },
    coverageAnalysis: 'perTest',
    concurrency: 4,
    timeoutMS: 10000,
    tempDirName: '.stryker-tmp',
  };
}

const STRYKER_TIMEOUT_MS = 30 * 60 * 1000;
const REPORT_REL_PATH = 'reports/mutation.json';
const TAIL_CHARS = 650;

function resolveStrykerCmd(cfg: Config): string[] {
  return cfg.strykerCmd ?? [resolve(process.cwd(), 'node_modules/.bin/stryker'), 'run'];
}

function tail(text: string): string {
  return text.length > TAIL_CHARS ? text.slice(text.length - TAIL_CHARS) : text;
}

/**
 * Judge the target repo's mutation score: create a fresh worktree at
 * <stateDir>/wt/judge from the base branch, optionally copy the run's
 * proved tests in, run Stryker there and score the JSON report. The
 * worktree is always removed again.
 */
export async function judge(deps: JudgeDeps, options: JudgeOptions = {}): Promise<JudgeResult> {
  const exec = deps.exec ?? realExec;
  const clock = deps.clock ?? (() => new Date());
  const start = clock().getTime();
  const { cfg } = deps;
  let git: Git;
  if (deps.git) {
    git = deps.git;
  } else {
    git = new Git(exec, cfg.targetRepo);
  }

  const worktree = join(cfg.stateDir, 'wt', 'judge');
  // Remove any stale worktree left behind by a crashed earlier judge run so
  // worktree add does not fail. The finally block removes it again.
  await git.removeWorktree(worktree);
  await git.addWorktree(worktree, cfg.targetBaseBranch);
  try {
    let testsAdded = 0;
    if (options.withProved && options.runId) {
      testsAdded = await copyProvedTests(cfg, options.runId, worktree);
    }

    await fs.writeFile(
      join(worktree, 'stryker.config.json'),
      JSON.stringify(buildStrykerConfig(cfg), null, 2),
      'utf8'
    );

    const [strykerCmd, ...strykerArgs] = resolveStrykerCmd(cfg);
    const execOpts: ExecOptions = { cwd: worktree, timeoutMs: STRYKER_TIMEOUT_MS };
    const result = await exec(strykerCmd, strykerArgs, execOpts);
    if (result.code !== 0) {
      const tailText = tail(`${result.stdout}\n${result.stderr}`.trim());
      throw new Error(`stryker failed with exit code ${result.code}\n${tailText}`);
    }

    const reportPath = join(worktree, REPORT_REL_PATH);
    let report: unknown;
    try {
      report = JSON.parse(await fs.readFile(reportPath, 'utf8'));
    } catch {
      const tailText = tail(result.stdout);
      throw new Error(`mutation report missing after Stryker exited 0\n${tailText}`);
    }

    const summary = summarizeMutationReport(report);
    return { ...summary, testsAdded, durationMs: clock().getTime() - start };
  } finally {
    await git.removeWorktree(worktree);
  }
}

async function copyProvedTests(cfg: Config, runId: string, worktree: string): Promise<number> {
  const provedDir = join(cfg.runsDir, runId, 'proved');
  let entries;
  try {
    entries = await fs.readdir(provedDir);
  } catch {
    return 0;
  }
  const destDir = join(worktree, 'test', 'saboteur');
  let copied = 0;
  for (const name of entries) {
    // The proved dir also holds <id>.diff artifacts; copy only the test files.
    if (!name.endsWith('.test.ts')) continue;
    const srcPath = join(provedDir, name);
    const stat = await fs.stat(srcPath);
    if (!stat.isFile()) continue;
    const code = await fs.readFile(srcPath, 'utf8');
    await fs.mkdir(destDir, { recursive: true });
    await fs.writeFile(join(destDir, name), code, 'utf8');
    copied++;
  }
  return copied;
}
