# Saboteur

**An overnight crew of agents that finds the silent ways your code can break, and leaves you a proven test for each one.**

Every night Saboteur plants realistic bugs (mutants) in a target repo. If the existing test suite still passes with a bug in place, that is a blind spot. A Hunter agent then writes a new test that catches it. Saboteur proves the test (it passes on `main` and fails on the bug) and opens it as a pull request. In the morning you get a report and a set of PRs.

Saboteur only ever **adds tests**. It never changes product code on `main`.

Built for the WeMakeDevs **Night Shift** hackathon with **Tirion** (coding agent), **Omega** (agent runtime) and **SonarQube Cloud** (code quality).

![Saboteur learning curve](runs/learning-curve.svg)

## Results so far

Target: [`unjs/ufo`](https://github.com/unjs/ufo), a URL utility library with a 93.8% coverage test suite, run against our fork [`NakulSingh156/ufo`](https://github.com/NakulSingh156/ufo).

| | Night 1 (17–18 Dec) | Live PR check (18 Dec) |
|---|---|---|
| Mutants planted | 31 | 7 |
| Killed by existing tests | 20 | 4 |
| Survived (blind spots) | 11 | 3 |
| Proven new tests | **5** | **2** |
| PRs opened | publishing was off | **2** ([#1](https://github.com/NakulSingh156/ufo/pull/1), [#2](https://github.com/NakulSingh156/ufo/pull/2)), all checks green |

A coverage report scores ufo's suite at 93.8%, but Saboteur still found code paths whose behaviour that suite never actually checks. Some of the blind spots it proved:

- `toASCII` mis-encodes characters whose leading surrogate is exactly `0xDBFF` (`src/punycode.ts`).
- A one-character query string vanishes from `$URL.search`, `fullpath` and `href` (`src/url.ts`).
- `withBase('/admin?redirect=x', '/admin')` doubles the base to `/admin/admin?...` (`src/utils.ts`).
- Strict `parseFilename` stops returning dotfiles such as `.env` (`src/parse.ts`).

Every run is logged in [`runs/`](runs/). Each one has an `events.jsonl` event log, a `morning-report.md` and the proven tests with their bug diffs under `proved/`.

## How it works

```
            ┌────────── Omega: supervisor, checkpoints, memory, run log ──────────┐
            │                                                                       │
  Scout ──► Saboteur ──► Referee ──► Hunter ──► Prover ──► Publisher ──► report
  where to   plant one   run the      write a     passes on   PR on the     morning
  attack     bug         suite        test that   main, fails fork          report
  (Sonar +   (Tirion or  killed? ──►  catches it  on the bug?
  history)   past fix)   next cycle   (Tirion)    else re-hunt
```

| Agent | What it does |
|---|---|
| **Scout** | Picks a file to attack. It scores files by size, open SonarQube issues, past survival rate and whether they have been attacked before, and skips past fix commits it already knows can't be resurrected. |
| **Saboteur** | Plants one small, realistic bug. Either Tirion writes a synthetic mutant, or Saboteur *resurrects* a bug a past commit fixed by reverting that fix. Guards reject anything that is not a small diff to product code. |
| **Referee** | Runs the target's test suite (with type checking) against the mutant. The result is **killed** (the suite caught it), **survived** (a blind spot) or **broken** (the code doesn't compile, so it is discarded). |
| **Hunter** | Tirion writes a new test for the survived mutant. The test must pass a network/IO guard, and the prompt never reveals the bug, so the test describes correct behaviour instead of encoding the mutation. |
| **Prover** | Runs the test on `main` (must pass), on the mutant (must fail) and runs the full suite on `main` (must stay green). If the proof fails, the Hunter gets the failure output and tries again. |
| **Publisher** | Formats the test with the target's own formatter, pushes a branch and opens a PR with the bug diff and a ✅/❌ proof table. It will only open PRs on the configured fork. |

### Built to run unattended all night

- **Crash-safe resume.** Every phase is checkpointed atomically. You can kill the process at any point (we tested `kill -9` mid-hunt) and the next start resumes in the same phase of the same cycle.
- **Omega subagent sessions.** Every Tirion call runs as an Omega `SubagentSupervisor` session in a `FileSubagentSessionStore`. Sessions left over from a dead process are swept on startup.
- **Sandboxed.** Tirion works only in git worktrees under `state/wt`. After every agent call the real target repo is checked: stray test files are removed and logged as `sandbox_escape`, and any other write stops the run.
- **Budgets and backoff.** Caps on cycles, hours (measured from the run's original start, so restarts don't reset the clock) and dollars. After repeated provider failures it backs off for 5 minutes, and it walks a model fallback chain.
- **Memory across nights.** `state/memory.json` remembers which files keep producing survivors and which commits can't be resurrected.

## Quality: SonarQube Cloud

- Saboteur's own code is scanned on every push by GitHub Actions ([`ci.yml`](.github/workflows/ci.yml)). The **Sonar way** quality gate is green, with 85.9% coverage on new code and 157 unit tests.
- The target fork runs its own Sonar scan. The Scout reads its issues through the SonarQube Web API to decide where to attack, and every PR Saboteur opens is checked by the same gate.
- Rule we keep: **never weaken the quality gate.** When coverage dropped below 80% on new code, we wrote tests to bring it back up; we did not lower the bar.

## Run it

Requirements: Node 22+, git, the GitHub CLI (`gh`, logged in) and the `tirion` CLI with a provider key stored in Tirion.

```bash
git clone https://github.com/NakulSingh156/saboteur.git
cd saboteur
npm install
cp .env.example .env   # then edit TARGET_REPO and the model chains
```

Point `TARGET_REPO` at a local clone of the repo you want to test (for us, the ufo fork with `npm install` already run in it).

```bash
npm run night    # run the crew (stops at MAX_CYCLES / MAX_HOURS / MAX_RUN_USD)
npm run status   # where the current run is
npm run report   # rewrite the morning report for the latest run
npm run chart    # rebuild runs/learning-curve.svg from all runs
npm test         # unit tests with coverage
```

PRs are only opened when `PUBLISH=1` and `TARGET_PR_REPO` matches the clone's `origin`. To keep it running through a whole night with automatic restarts on macOS, use the restart loop in `state/overnight.sh` under `caffeinate`. On Linux, use a systemd unit with `Restart=always`.

Main settings in `.env`:

| Variable | Meaning |
|---|---|
| `TARGET_REPO`, `TARGET_SRC_DIR` | The repo to attack and its source folder |
| `TARGET_TEST_CMD`, `TARGET_FORMAT_CMD` | Test and formatter commands as JSON arrays |
| `SABOTEUR_MODELS`, `HUNTER_MODELS` | Model fallback chains, as `provider:model` |
| `MAX_CYCLES`, `MAX_HOURS`, `MAX_RUN_USD` | Budgets |
| `PUBLISH`, `TARGET_PR_REPO` | Turn PRs on, and the only repo they may go to |
| `SONAR_URL`, `SONAR_TARGET_PROJECT`, `SONAR_TOKEN` | SonarQube Web API (the token is optional for public projects) |

We ran everything on free tiers: NVIDIA's hosted models (`nvidia/nemotron-3-ultra-550b-a55b`, `qwen/qwen4-35b-a3b`, `moonshotai/kimi-k3.1-pro`) through Tirion's OpenAI-compatible provider, with Gemini Flash Lite as a fallback.

## AI tools used

- **Tirion** wrote Saboteur's code. Every build step is a task prompt committed in [`tasks/`](tasks/) (`NN.md` is the prompt, `NN.msg` the commit message), run by [`tasks/run.sh`](tasks/run.sh) in headless mode and committed only when Tirion finished it. Inside the product, Tirion is also the engine that plants synthetic mutants and writes the Hunter's tests.
- **Omega** (`@future-agi/omega-core`) is the agent runtime: subagent supervision, session store, sandbox and stale-session sweep. The `omega.*.json` files are the Omega project scaffold.
- **SonarQube Cloud** provides the quality gate on Saboteur itself and the issue data the Scout uses for targeting.
- **Claude** (Anthropic) helped as a planning assistant: it wrote the spec ([`docs/SPEC.md`](docs/SPEC.md)) and the task prompts, reviewed Tirion's output and debugged the overnight runs.

## Repo layout

```
src/            the crew (agents/, loop.ts, cli.ts, chart.ts, ...)
test/           vitest unit tests (no network, no real Tirion)
docs/SPEC.md    the build spec every Tirion task was written against
tasks/          the Tirion task prompts that built this repo
runs/           run logs, morning reports, proven tests, learning curve
```

## Team

- Nakul Singh ([@NakulSingh156](https://github.com/NakulSingh156))
- Vaibhav ([@vaibhavbutul-work](https://github.com/vaibhavbutul-work))

## License

See [LICENSE](LICENSE).
