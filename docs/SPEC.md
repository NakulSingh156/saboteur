# Saboteur: build spec

Saboteur is a night crew of agents that finds the **silent ways a codebase can break**.
Every night it plants realistic bugs (mutants) in a target repo. When the existing tests do **not** catch a bug,
a Hunter agent writes a new test that does. The test is proved (fails on the bug, passes on main) and opened as a PR.
Saboteur only ever **adds tests**; it never changes product code on main.

- Runtime: Node 22+, TypeScript, ESM (`"type": "module"`), run with `tsx`.
- Agent runtime: `@future-agi/omega-core` (Omega). Every agent step that calls Tirion runs as an Omega subagent session
  through `SubagentSupervisor` + `FileSubagentSessionStore` so a crashed night can be resumed and audited.
- Coding agent inside the loop: the `tirion` CLI in headless mode.
- Code quality: SonarQube Cloud. The loop reads SonarQube's Web API to aim sabotage and to check the quality gate.
- Target repo (default): a local clone of `unjs/ufo` (fork `NakulSingh156/ufo`), vitest tests in about 4 s.

## Folder layout

```
src/
  config.ts          load + validate config from env
  exec.ts            Exec type + real implementation (child_process.spawn)
  runlog.ts          JSONL event log in runs/<runId>/
  checkpoint.ts      atomic checkpoint file for resume
  ledger.ts          spend ledger + budget cap
  memory.ts          blind-spot memory across nights
  guards.ts          pure validation of mutant diffs and hunter tests
  git.ts             git worktree helpers (uses Exec)
  sonar.ts           SonarQube Web API client (uses fetch, injectable)
  tirion.ts          run tirion headless as an Omega subagent, parse result-json, model fallback
  agents/scout.ts    choose where to attack
  agents/saboteur.ts plant one bug (synthetic via Tirion, or resurrected from a past fix commit)
  agents/referee.ts  run target tests against the mutant: killed or survived
  agents/hunter.ts   Tirion writes a test that catches a survived mutant
  agents/prover.ts   prove the test: passes on main, fails on mutant
  agents/publisher.ts push branch + open PR on the fork (only when PUBLISH=1)
  report.ts          morning report markdown from the run's events
  loop.ts            the night loop: phases, checkpoints, budget, signals
  cli.ts             entry: `night`, `report`, `status`
test/                vitest unit tests for every module (no network, no real tirion)
runs/                run logs (committed; required by the hackathon)
state/               checkpoint, memory, omega sessions (gitignored)
```

## Rules for all code

- No `any`. Strict TS. Small pure functions where possible.
- **Everything external is injected** (`Exec`, `fetch`, clock, tirion runner) so unit tests never touch the network,
  git remotes, or the real `tirion`.
- Never log secrets (SONAR_TOKEN, GITHUB token, API keys). `runlog` must redact any env value whose key ends in
  `TOKEN`, `KEY` or `SECRET` if it appears in a string.
- Files are written atomically: write `<file>.tmp` then `rename`.
- Every module has a test file `test/<module>.test.ts`; aim for 85%+ line coverage on `src/`.

## Module contracts

### config.ts
```ts
export interface Config {
  targetRepo: string;          // TARGET_REPO, absolute path of the local target clone (required)
  targetSrcGlob: string;       // TARGET_SRC_DIR, default "src"
  targetTestCmd: string[];     // TARGET_TEST_CMD, default ["npx","vitest","run","--reporter=dot"]
  targetFormatCmd?: string[];  // TARGET_FORMAT_CMD, JSON array, optional
  targetBaseBranch: string;    // TARGET_BASE_BRANCH, default "main"
  sonarUrl: string;            // SONAR_URL, default "https://sonarcloud.io"
  sonarProject?: string;       // SONAR_TARGET_PROJECT, e.g. "NakulSingh156_ufo"
  sonarToken?: string;         // SONAR_TOKEN
  models: { saboteur: string[]; hunter: string[] };  // SABOTEUR_MODELS / HUNTER_MODELS, comma lists = fallback chain
  maxRunUsd: number;           // MAX_RUN_USD, default 2
  maxCycles: number;           // MAX_CYCLES, default 50
  maxHours: number;            // MAX_HOURS, default 8
  hunterAttempts: number;      // HUNTER_ATTEMPTS, default 2
  tirionBin: string;           // TIRION_BIN, default "tirion"
  tirionTimeoutS: number;      // TIRION_TIMEOUT_S, default 600
  publish: boolean;            // PUBLISH === "1"
  runsDir: string;             // RUNS_DIR, default "<cwd>/runs"
  stateDir: string;            // STATE_DIR, default "<cwd>/state"
}
export function loadConfig(env: Record<string, string | undefined>, cwd: string): Config;
```
Defaults for models: saboteur `["gemini-3.1-flash-lite","gemini-3-flash-preview"]`,
hunter `["gemini-3.8-flash","gemini-3-flash-preview","gemini-3.1-flash-lite"]`.
Throws `ConfigError` with a clear message for a missing TARGET_REPO or a non-positive number.

### exec.ts
```ts
export interface ExecResult { code: number; stdout: string; stderr: string; timedOut: boolean; durationMs: number }
export interface ExecOptions { cwd: string; timeoutMs?: number; env?: Record<string,string>; input?: string }
export type Exec = (cmd: string, args: string[], opts: ExecOptions) => Promise<ExecResult>;
export const realExec: Exec;   // spawn, no shell, kills process group on timeout (SIGTERM then SIGKILL after 5 s)
```

### runlog.ts
```ts
export type EventType = "run_started"|"run_resumed"|"cycle_started"|"target_chosen"|"mutant_planted"|"mutant_rejected"
 |"mutant_killed"|"mutant_survived"|"hunter_attempt"|"test_proved"|"test_failed_proof"|"mutant_parked"
 |"pr_opened"|"budget_stop"|"time_stop"|"cycle_error"|"run_finished"|"gate_status";
export interface RunEvent { ts: string; runId: string; cycle: number; type: EventType; data: Record<string, unknown> }
export class RunLog {
  constructor(runsDir: string, runId: string, clock?: () => Date, secrets?: string[]);
  readonly dir: string;                              // runs/<runId>
  append(cycle: number, type: EventType, data?: Record<string, unknown>): Promise<RunEvent>;
  readAll(): Promise<RunEvent[]>;                    // tolerate a torn last line (skip it)
}
export function newRunId(clock: () => Date): string; // "2026-12-17T21-30-00Z" style, filesystem safe
```
Writes `runs/<runId>/events.jsonl` (append) and also prints one short human line per event to stdout.

### checkpoint.ts
```ts
export type Phase = "scout"|"sabotage"|"referee"|"hunt"|"prove"|"publish"|"done";
export interface Checkpoint {
  runId: string; startedAt: string; cycle: number; phase: Phase;
  spentUsd: number;
  current?: { mutantId: string; file: string; kind: "synthetic"|"resurrection"; diff?: string;
              description?: string; testPath?: string; testCode?: string; attempts: number; commit?: string };
  stats: { planted: number; killed: number; survived: number; proved: number; parked: number; prs: number };
}
export class CheckpointStore {
  constructor(file: string);
  load(): Promise<Checkpoint | undefined>;   // undefined if missing; throws on corrupt JSON with a clear message
  save(cp: Checkpoint): Promise<void>;       // atomic
  clear(): Promise<void>;
}
export function freshCheckpoint(runId: string, now: Date): Checkpoint;
```

### ledger.ts
```ts
export class Ledger {
  constructor(maxUsd: number, spentUsd?: number);
  add(usd: number | null | undefined): void;    // null/undefined/NaN adds 0 but increments unknownCount
  get spent(): number; get remaining(): number; get unknownCount(): number;
  canSpend(estimateUsd: number): boolean;        // spent + estimate <= max
}
```

### memory.ts (blind-spot memory, persists across nights in state/memory.json)
```ts
export interface FileStats { planted: number; killed: number; survived: number; proved: number; parked: number }
export interface Memory { version: 1; files: Record<string, FileStats>; patterns: { description: string; file: string; outcome: "killed"|"survived"|"proved"|"parked"; at: string }[] }
export class MemoryStore {
  constructor(file: string);
  load(): Promise<Memory>;                    // empty memory if missing
  save(m: Memory): Promise<void>;             // atomic; keep only the last 200 patterns
}
export function recordOutcome(m: Memory, file: string, description: string, outcome: "killed"|"survived"|"proved"|"parked", at: string): Memory; // pure, returns new object
export function survivalRate(s: FileStats): number;  // survived / planted, 0 when planted is 0
export function recentPatterns(m: Memory, outcome: string, n: number): string[];
```

### guards.ts (pure)
```ts
export interface DiffCheck { ok: boolean; reason?: string; files: string[]; addedLines: number; removedLines: number }
export function parseUnifiedDiff(diff: string): { files: string[]; added: number; removed: number };
export function checkMutantDiff(diff: string, srcDir: string, maxChangedLines?: number /*default 12*/): DiffCheck;
//   ok only if: diff non-empty, touches exactly ONE file, that file is under srcDir and is not a test file
//   (no ".test." / ".spec." / "/test/"), and added+removed <= maxChangedLines.
export function checkHunterTest(code: string, srcDir: string): { ok: boolean; reason?: string };
//   ok only if: contains `import` from vitest, contains at least one `expect(`, has no `.skip`/`.only`/`.todo`,
//   no `process.exit`, no network (`fetch(`, `http`), and no import of a mutant path outside srcDir.
export function mutantId(file: string, diff: string): string;  // short stable hash (sha1 first 10 hex)
```

### git.ts
```ts
export class Git {
  constructor(exec: Exec, repo: string);
  headSha(ref?: string): Promise<string>;
  addWorktree(path: string, ref: string): Promise<void>;     // git worktree add --detach <path> <ref>; also symlink <repo>/node_modules into it
  removeWorktree(path: string): Promise<void>;               // git worktree remove --force; ignore "not a working tree"
  diff(cwd: string, paths?: string[]): Promise<string>;      // git diff (unstaged) in a worktree
  resetHard(cwd: string): Promise<void>;                     // git checkout -- . && git clean -fd (keeps node_modules symlink)
  applyPatch(cwd: string, patch: string, reverse?: boolean): Promise<boolean>; // git apply [-R] via stdin; false on failure
  fixCommits(srcDir: string, limit: number): Promise<{ sha: string; subject: string }[]>; // git log --format=%H%x09%s -i --grep=^fix -- srcDir
  showPatch(sha: string, srcDir: string): Promise<string>;   // git show --format= <sha> -- srcDir (src only, excludes test files)
}
```

### sonar.ts
```ts
export interface SonarHotspot { file: string; line?: number; rule: string; message: string; severity: string }
export class Sonar {
  constructor(opts: { url: string; token?: string; fetchFn?: typeof fetch });
  issuesByFile(project: string): Promise<Record<string, SonarHotspot[]>>;  // GET /api/issues/search?componentKeys=&resolved=false&ps=500 ; file = component after "project:"
  hotspotsByFile(project: string): Promise<Record<string, SonarHotspot[]>>; // GET /api/hotspots/search?projectKey=&ps=500
  qualityGate(project: string, pullRequest?: string): Promise<{ status: "OK"|"ERROR"|"WARN"|"NONE"; conditions: { metric: string; status: string; actual?: string }[] }>; // GET /api/qualitygates/project_status
}
```
Auth: `Authorization: Bearer <token>` when a token is set. Any network/HTTP error returns empty results
(issues/hotspots) or `status: "NONE"` (gate) and never throws: the night must keep running if SonarQube is down.

### tirion.ts
```ts
export interface TirionRequest { prompt: string; cwd: string; mode: "build"|"ask"; models: string[]; timeoutS: number; label: string }
export interface TirionResult { ok: boolean; model?: string; text: string; costUsd: number | null; exitCode: number; sessionId?: string; error?: string; attempts: { model: string; exitCode: number; error?: string }[] }
export type TirionRunner = (req: TirionRequest) => Promise<TirionResult>;
export function parseResultJson(stdout: string): { ok: boolean; text: string; costUsd: number | null; sessionId?: string; error?: string; exitCode: number };
//   reads tirion's result-json: outcome.status === "completed" => ok; final_text => text;
//   usage.session.estimated_usd_micros / 1e6 => costUsd (null when null); session_id; error.
export function isRetryable(exitCode: number, error?: string): boolean;  // 75 provider lost, 143 timeout, or error mentions "high demand"/"503"/"UNAVAILABLE"/"429"/"RESOURCE_EXHAUSTED"
export function createOmegaTirionRunner(opts: { bin: string; supervisor: SubagentSupervisor; sandbox: Sandbox; runId: string; log?: RunLog }): TirionRunner;
```
`createOmegaTirionRunner` tries each model in `models` in order. For each try it starts an Omega subagent session:
`supervisor.start({ task: req.label, profile: { id: "tirion-"+label, name: label, runtime: "code-agent", command: bin, args: [...] }, sandbox, parent: { runId } })`
then `supervisor.wait(id)`, and parses `record.result.stdout` with `parseResultJson`.
Tirion args: `--prompt <prompt> --mode <mode> --build-base-model <model> --in-process --format result-json --timeout <timeoutS> --prompt-permission-mode allow-and-record --access workspace -C <cwd>`.
Moves to the next model only when `isRetryable`; returns the first success, or the last failure with all attempts.
Sum costs over attempts where known.

### agents/scout.ts
```ts
export interface Target { file: string; kind: "synthetic"|"resurrection"; reason: string; commit?: { sha: string; subject: string }; score: number }
export function scoreFiles(input: { files: string[]; lines: Record<string, number>; issues: Record<string, number>; memory: Memory }): { file: string; score: number; reason: string }[];
//   score = log2(1+lines) + 2*issues + 3*survivalRate(file) + 1 if never planted; reason names the biggest factor.
export async function scout(deps: { git: Git; sonar: Sonar; cfg: Config; memory: Memory; listSrcFiles: () => Promise<{ file: string; lines: number }[]>; rng: () => number; cycle: number; usedCommits: Set<string> }): Promise<Target>;
//   every 3rd cycle (cycle % 3 === 0) try a resurrection: pick an unused fix commit whose patch touches exactly one src file.
//   otherwise pick a synthetic target: weighted random over scoreFiles (rng injected for tests).
```

### agents/saboteur.ts
```ts
export interface Mutant { id: string; file: string; kind: "synthetic"|"resurrection"; diff: string; description: string; commit?: string; costUsd: number | null }
export function saboteurPrompt(target: Target, avoid: string[], survivedBefore: string[]): string;
export async function plantMutant(deps: { tirion: TirionRunner; git: Git; cfg: Config; worktree: string }, target: Target, memory: Memory): Promise<Mutant | { rejected: string; costUsd: number | null }>;
```
Synthetic: run Tirion in build mode in the mutant worktree with a prompt that says: change exactly ONE small thing in
`<file>` to introduce a realistic, subtle behavioural bug a real developer could make (off-by-one, wrong comparison, missed
edge case, wrong default, swapped condition, dropped encoding step). Do not touch any other file, do not touch tests,
do not add comments that reveal the bug, keep it compiling. End the answer with one line `BUG: <one sentence>`.
Include up to 5 `avoid` descriptions (already tried) and up to 5 `survivedBefore` descriptions (to explore similar blind spots).
Then `git.diff(worktree)`, `checkMutantDiff`; reject otherwise. Description = text after `BUG:`.
Resurrection: `git.showPatch(sha)` then `applyPatch(worktree, patch, reverse=true)`; if it fails, reject.

### agents/referee.ts
```ts
export async function referee(deps: { exec: Exec; cfg: Config }, worktree: string): Promise<{ verdict: "killed"|"survived"|"broken"; durationMs: number; output: string }>;
```
Runs `cfg.targetTestCmd` in the worktree (timeout 180 s). exit 0 => survived; non-zero with test failures => killed;
if output shows a compile/syntax error or a timeout => broken (mutant is rejected). Output trimmed to the last 4000 chars.

### agents/hunter.ts
```ts
export function hunterPrompt(m: Mutant, testPath: string, previousFailure?: string): string;
export async function hunt(deps: { tirion: TirionRunner; git: Git; exec: Exec; cfg: Config; worktree: string /* clean, at main */ }, m: Mutant, attempt: number, previousFailure?: string): Promise<{ testPath: string; code: string; costUsd: number | null } | { error: string; costUsd: number | null }>;
```
The Hunter works in a **clean worktree at main** (it must not see the bug in the code, only its description and diff).
Prompt: here is a bug someone could introduce (diff + sentence); write ONE new vitest file at `test/saboteur/<mutantId>.test.ts`
that passes on the current code and would fail if this bug were introduced; test behaviour through the public API
(`../../src` index exports); no snapshots; no changes to any other file. After Tirion runs, read the file, `checkHunterTest`,
and make sure `git diff`/untracked files show only that one new file (else reset and return error).

### agents/prover.ts
```ts
export interface Proof { passesOnMain: boolean; failsOnMutant: boolean; suiteGreenOnMain: boolean; mainOutput: string; mutantOutput: string }
export async function prove(deps: { exec: Exec; git: Git; cfg: Config }, mainWt: string, m: Mutant, testPath: string): Promise<Proof>;
```
Run only the new test file on main (`npx vitest run <testPath>`), apply the mutant diff, run it again (must fail),
reverse the diff, run the full suite (must pass). Proof is valid only if all three hold.

### agents/publisher.ts
```ts
export function prBody(m: Mutant, proof: Proof, runId: string): string;  // markdown: the bug, the diff, proof table, outputs (trimmed)
export async function publish(deps: { exec: Exec; git: Git; cfg: Config }, mainWt: string, m: Mutant, testPath: string, proof: Proof, runId: string): Promise<{ url?: string; skipped?: string }>;
```
If `!cfg.publish` return `{ skipped: "PUBLISH not set" }`. Else: branch `saboteur/<mutantId>`, ensure test file ends with exactly one newline, run `cfg.targetFormatCmd` with test path appended if set (skip on non-zero exit), commit only the test file
with message `test: catch <short description> (saboteur <mutantId>)`, `git push origin <branch>`,
`gh pr create --repo <origin owner/repo> --base main --head <branch> --title ... --body-file <tmp>`.

### report.ts
```ts
export function morningReport(events: RunEvent[], memory: Memory): string;
```
Markdown with: headline "N silent ways your code could break were found tonight"; table of proved blind spots
(file, bug sentence, test path, PR link); killed vs survived counts and the night's "test-suite strength" =
killed/(killed+survived); per-file survival rates from memory (top 5); spend; parked mutants; duration.
Written to `runs/<runId>/morning-report.md` and `runs/latest-report.md`.

### loop.ts
```ts
export interface LoopDeps { cfg: Config; exec: Exec; git: Git; sonar: Sonar; tirion: TirionRunner; clock: () => Date; rng: () => number; checkpoints: CheckpointStore; memoryStore: MemoryStore; log: (runId: string) => RunLog; listSrcFiles: () => Promise<{ file: string; lines: number }[]>; stopSignal: { stopped: boolean } }
export async function runNight(deps: LoopDeps): Promise<Checkpoint>;
```
- If a checkpoint exists and its phase is not "done", **resume** it (log `run_resumed`) from the saved phase with the saved
  `current` mutant; otherwise start a fresh run (`run_started`).
- Worktrees: `<stateDir>/wt/mutant` and `<stateDir>/wt/main`, always re-created from the base branch at the start of
  a cycle and after a resume (remove + add), then the saved mutant diff is re-applied when resuming at referee/hunt/prove.
- Each cycle: scout → sabotage → referee → (if survived) hunt (up to hunterAttempts; each failed proof feeds the failure
  output to the next attempt) → prove → publish. A mutant that is killed or broken ends the cycle.
  A survived mutant whose tests cannot be proved after all attempts is **parked** (likely equivalent mutant).
- After every phase: update stats, `spentUsd` from the ledger, save the checkpoint, update memory, append events.
- Stop when: `stopSignal.stopped`, cycles >= maxCycles, hours >= maxHours, or `!ledger.canSpend(0.05)` (log budget_stop/time_stop).
- Any thrown error inside a cycle is caught, logged as `cycle_error`, the worktrees are reset, and the loop continues
  with the next cycle (at most 5 consecutive errors, then stop).
- At the end: phase "done", write the morning report, log `run_finished`.

### cli.ts
`tsx src/cli.ts night` builds real deps (realExec, Omega SubagentSupervisor with FileSubagentSessionStore at
`<stateDir>/omega-sessions.json`, LocalSandbox rooted at the target repo's parent, fetch) and calls `runNight`.
SIGINT/SIGTERM set `stopSignal.stopped = true` (finish the current phase, save, exit 0). On start, call
`supervisor.sweepStaleSessions("previous process died")` so sessions from a killed process are closed.
`tsx src/cli.ts report [runId]` rewrites the morning report. `tsx src/cli.ts status` prints the checkpoint.

## package.json scripts
`night`, `report`, `status`, `chart`, `test` (`vitest run --coverage`), `typecheck` (`tsc --noEmit`).

### chart.ts
```ts
export interface NightSeries {
  label: string;
  points: { hours: number; planted: number; killed: number; proved: number }[];
  totals: { planted: number; killed: number; survived: number; proved: number; prs: number }
}
export function buildSeries(label: string, events: RunEvent[]): NightSeries;
export function renderSvg(nights: NightSeries[]): string;
```
- `buildSeries` computes hours since first event, one point per planted/killed/proved event with cumulative counts, first point at hours=0.
- `renderSvg` produces a 900x420 SVG with white background, left panel showing proved vs hours step lines per night with legend, right panel showing kill rate bars with percentages and caption "kill rate = existing tests caught the bug". Colors: older nights #9ca3af, newest #2563eb; text #111827; font-family system-ui, sans-serif. Escapes &, <, > in labels.

### cli.ts
New command `chart [runId...]`. With no ids, uses every directory in `cfg.runsDir` with an events.jsonl containing at least 5 mutant_planted events, sorted by name. Labels each night "Night N (YYYY-MM-DD)" using date of first event. Writes `runs/learning-curve.svg` and prints its path.
Add devDependencies `vitest` and `@vitest/coverage-v8`; coverage reporter `lcov` into `coverage/` for SonarQube.
