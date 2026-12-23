# Saboteur

**A night crew of agents that finds the silent ways your code can break, and leaves behind the tests that prove it.**

Every night Saboteur plants small, realistic bugs in a target repo. When the existing test suite does **not** notice a bug, the bug is a blind spot. A Hunter agent then writes a new test that catches it, a Prover checks that the test really fails on the bug and passes on clean `main`, and a Publisher opens a pull request with that proof. In the morning you get a report: *"N silent ways your code could break were found tonight."*

Saboteur only ever **adds tests**. It never changes product code on `main`.

Built for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift) with **Tirion** (Sonar's coding agent), **Omega** (Future AGI's agent runtime) and **SonarQube Cloud**.

| | |
|---|---|
| Agent repo | [NakulSingh156/saboteur](https://github.com/NakulSingh156/saboteur) |
| Target repo | [NakulSingh156/ufo](https://github.com/NakulSingh156/ufo), a fork of [unjs/ufo](https://github.com/unjs/ufo) (489 tests, about 3 s) |
| SonarQube Cloud | [NakulSingh156_saboteur](https://sonarcloud.io/project/overview?id=NakulSingh156_saboteur) · [NakulSingh156_ufo](https://sonarcloud.io/project/overview?id=NakulSingh156_ufo) |
| Overnight logs | [`runs/`](runs/) (one folder per night, `events.jsonl` + `morning-report.md` + proven tests) |
| More than 6 h hands-off | [Night 2](runs/2026-12-18T21-27-38.921Z/) (7 h 28 min), [night 3](runs/2026-12-20T14-06-35.885Z/) (7 h 56 min) and [night 4](runs/2026-12-21T14-01-10.478Z/) (7 h 34 min) each ran from start to finish without a restart |
| Pull the plug | [Try it yourself](#pull-the-plug) |
| Demo video | [Watch it on YouTube](https://youtu.be/FYY2-vY8a1g) (2:58) · [script and notes](docs/DEMO.md) |

![Saboteur learning curve: proven blind spots over the hours of each run, and the kill rate per run](runs/learning-curve.svg)

## The crew

```mermaid
flowchart LR
    S[Scout<br/>pick a target] --> B[Saboteur<br/>plant one bug]
    B --> R{Referee<br/>run the suite}
    R -- tests fail: killed --> S
    R -- tests pass: survived --> H[Hunter<br/>write a test]
    H --> P{Prover<br/>fails on bug?<br/>passes on main?}
    P -- no, retry --> H
    P -- yes --> U[Publisher<br/>open a PR]
    U --> S
    O[[Omega<br/>supervisor · checkpoints · memory · budget]] -.-> S & B & R & H & P & U
    Q[(SonarQube<br/>issues + quality gate)] -.-> S
```

| Agent | What it does | Code |
|---|---|---|
| **Scout** | Picks the file to attack. It weighs file size, open SonarQube issues and the blind-spot memory from past nights. Every third cycle it runs **Bug Resurrection**: it replays a real past bug-fix commit from the target's git history in reverse, each fix once. | [`src/agents/scout.ts`](src/agents/scout.ts) |
| **Saboteur** | Has Tirion change exactly one small thing in that file (an off-by-one, a flipped comparison, a missed edge case) in a throw-away git worktree, and describe it in one sentence. Guards reject diffs that touch more than one file, touch tests or are too big. | [`src/agents/saboteur.ts`](src/agents/saboteur.ts), [`src/guards.ts`](src/guards.ts) |
| **Referee** | Runs the target's full test suite against the mutant. If the tests fail, the bug was *killed*. If they pass, it *survived*: a blind spot. | [`src/agents/referee.ts`](src/agents/referee.ts) |
| **Hunter** | Gets the bug's diff and sentence, and has Tirion write **one** new vitest file in a clean worktree at `main`. Any change to another file is rejected. | [`src/agents/hunter.ts`](src/agents/hunter.ts) |
| **Prover** | Runs the new test on `main` (must pass), applies the bug (must fail), then runs the whole suite on `main` (must stay green). Only all three together count as a proof. | [`src/agents/prover.ts`](src/agents/prover.ts) |
| **Publisher** | Formats the test, pushes a `saboteur/<id>` branch and opens a PR on the target with the bug, the diff and the proof table. | [`src/agents/publisher.ts`](src/agents/publisher.ts) |
| **Omega** | Every Tirion call runs as an Omega subagent session (`SubagentSupervisor` + `FileSubagentSessionStore`), so a crashed night can be audited and stale sessions are swept on restart. The night loop around it keeps the checkpoint, the budget ledger and the memory across nights. | [`src/tirion.ts`](src/tirion.ts), [`src/loop.ts`](src/loop.ts) |

### Built to be left running

- **Crash-safe.** After every phase (scout → sabotage → referee → hunt → prove → publish) the loop writes an atomic checkpoint. Kill the process and start it again: it logs `run_resumed` and carries on with the same mutant in the same phase (or with the same file, if no bug was planted yet). Model calls left running by a hard kill are stopped first.
- **Bounded.** It stops at `MAX_CYCLES`, `MAX_HOURS` or `MAX_RUN_USD`, after 5 errors in a row, or on Ctrl+C. Ctrl+C (SIGINT/SIGTERM) only pauses the run: it logs `run_stopped` and the next `npm run night` resumes it. `MAX_HOURS` counts from the run's original start, so restarts don't reset the clock. After 3 provider failures in a row it backs off for 5 minutes.
- **Sandboxed.** Tirion only works in git worktrees under `state/wt`. After every agent call the real target repo is checked: a stray test file is removed and logged as `sandbox_escape`, and any other write stops the run.
- **Model fallback.** Each agent has a chain of models. If one fails, the next one is tried. A model that is slow or out of quota is skipped for 30 minutes, or for as long as the provider asks. If our own connection drops, the same model is asked again after a minute. Every attempt is logged as `model_attempt`.
- **Learns.** `state/memory.json` remembers which files and kinds of bugs survive, so later nights aim at the weakest spots. (Survivors were not recorded before 22 Dec, so nights 1 to 4 chose files without this signal; fixed in [#28](https://github.com/NakulSingh156/saboteur/pull/28).) Past fixes that were already replayed, or no longer apply, are skipped. A new mutant that adds the same line to the same file as an already-proved one, from any night, is rejected as a duplicate, so the same blind spot is not published twice.
- **Readable log.** Every event goes to `runs/<runId>/events.jsonl` and becomes a morning report.

### Watch it work

```bash
npm run viz            # then open http://localhost:4173/viz
```

![The crew drawn as a building with its floors apart. The Hunter's floor, Tirion + Omega and Gemini are lit because they are working.](docs/live-view.jpg)

The crew is drawn as a night-shift building: one agent per floor, a lift that carries the bug down, and the outside services across the street. A window is lit only while that part is really working, and nothing moves when nothing happens. It follows a running night live, or replays any night in `runs/`.

| Key | |
|---|---|
| `E` | Take the building apart, or put it back |
| `T` | Guided tour of one real bug, about 70 seconds |
| `R` | Replay the last bugs of the night at 1×, 10×, 30× or 120×. Drag the time line to jump |
| `1`–`6`, click, wheel | Go inside an agent, then to its newest record (for the Saboteur, the bug's diff) |
| `L` | Back to the live crew |
| `?` | All keys |

Everything on the page comes from two files the crew writes: `events.jsonl` and `steps.jsonl` (one line when a step starts and one when it ends, with the parts it touched). Nights 1 to 5 were recorded before `steps.jsonl` existed, so their replays leave SonarQube, storage and the ufo copies dark, and the page says so. It works offline and only reads files; it can't change a run.

## Results so far

From the first overnight run, [`runs/2026-12-17T21-32-14.451Z`](runs/2026-12-17T21-32-14.451Z/morning-report.md) (7.5 h, 103 cycles; restarted by hand twice early on, so its longest hands-off stretch is 6.3 h):

- **31** bugs planted, **20** killed by the existing suite, **11** survived. Test-suite strength: **64.5%**.
- **5** blind spots proved with new tests. Four have their test and bug saved in `proved/`; the fifth (`3ed3a636f1`) was proved before saving existed, so it can't be re-checked. For example:
  - `withBase("/admin?redirect=x", "/admin")` would silently become `/admin/admin?redirect=x`.
  - A one-character query string would be dropped from `$URL.search`.
  - Dotfiles such as `/path/.env` would stop being recognised as file names in strict mode.
- Proven tests and their bugs are kept in `runs/<runId>/proved/`. PRs on the target: [NakulSingh156/ufo/pulls](https://github.com/NakulSingh156/ufo/pulls).

Live PR check, [`runs/2026-12-18T12-03-17.871Z`](runs/2026-12-18T12-03-17.871Z/morning-report.md) (2 h, publishing on): 7 bugs planted, 4 killed, 2 proved, and the crew opened both PRs on its own. Every check on them passes (CI, lint, SonarQube):

- [NakulSingh156/ufo#1](https://github.com/NakulSingh156/ufo/pull/1): `toASCII` mis-encodes characters whose leading surrogate is exactly `0xDBFF` (`src/punycode.ts`).
- [NakulSingh156/ufo#2](https://github.com/NakulSingh156/ufo/pull/2): a one-character query string disappears from `$URL.search` (`src/url.ts`).

Second overnight run, [`runs/2026-12-18T21-27-38.921Z`](runs/2026-12-18T21-27-38.921Z/morning-report.md) (7.5 h unattended with no restarts, 61 cycles, publishing on, $0.16 of free-tier credit):

- **45** bugs planted, **32** killed, **13** survived. Test-suite strength: **71.1%**.
- **8** blind spots proved, and the crew opened **8 PRs** on its own ([#3](https://github.com/NakulSingh156/ufo/pull/3) to [#10](https://github.com/NakulSingh156/ufo/pull/10)). Every check on all of them passes. For example:
  - Two-letter protocols such as `sc://host/path` would stop being parsed ([#4](https://github.com/NakulSingh156/ufo/pull/4)).
  - `isAbsolute` would call relative paths like `foo/bar` absolute ([#6](https://github.com/NakulSingh156/ufo/pull/6)).
  - Usernames and passwords with `@` or `:` would be written raw into `href`, corrupting the URL ([#7](https://github.com/NakulSingh156/ufo/pull/7)).
- **Independent check (Stryker):** adding this night's 8 proved tests raises ufo's Stryker mutation score from **82.20%** to **84.17%** (+1.97 points: 20 more mutants killed, 11 previously untested mutants now covered). See [`judge.json`](runs/2026-12-18T21-27-38.921Z/judge.json). Stryker is a separate tool with its own mutants, so this checks the crew's numbers from outside.

Third overnight run, [`runs/2026-12-20T14-06-35.885Z`](runs/2026-12-20T14-06-35.885Z/morning-report.md) (8 h unattended, publishing on, NVIDIA free tier, $0 spent):

- **6** bugs planted, **3** killed, **3** survived; **1** blind spot proved and published: `encodeHost` would silently lowercase hostnames ([#11](https://github.com/NakulSingh156/ufo/pull/11)). Stryker: 82.20% → 82.40% ([`judge.json`](runs/2026-12-20T14-06-35.885Z/judge.json)).
- A bad night, kept as it happened: from about 2 h in, the model provider kept stalling, and 10 of 17 cycles hit the 15-minute Tirion limit. The crew kept going, stayed within its limits and stopped on time, but found little. See [#5](https://github.com/NakulSingh156/saboteur/issues/5).

Fourth overnight run, [`runs/2026-12-21T14-01-10.478Z`](runs/2026-12-21T14-01-10.478Z/morning-report.md) (7.6 h unattended with no restarts, publishing on, NVIDIA and Gemini free tiers; Tirion estimates $0.45 at list prices):

- **27** bugs planted, **17** killed, **10** survived; **7** blind spots proved and published ([#12](https://github.com/NakulSingh156/ufo/pull/12)–[#18](https://github.com/NakulSingh156/ufo/pull/18)). Two of them, [#13](https://github.com/NakulSingh156/ufo/pull/13) and [#16](https://github.com/NakulSingh156/ufo/pull/16), catch the same `parseAuth` bug (#16 is now closed as a duplicate), and [#14](https://github.com/NakulSingh156/ufo/pull/14) repeats night 3's [#11](https://github.com/NakulSingh156/ufo/pull/11), so 5 of the 7 are new blind spots. Repeats are rejected since [#24](https://github.com/NakulSingh156/saboteur/pull/24).
- **Independent check (Stryker):** 82.20% → **83.38%** (+1.18 points: 12 more mutants killed) ([`judge.json`](runs/2026-12-21T14-01-10.478Z/judge.json)).
- The first run with the model cooldown ([#17](https://github.com/NakulSingh156/saboteur/pull/17)). NVIDIA was still slow at the start, and Gemini ran out of free quota near the end: 3 of 32 cycles were lost to provider failures, against 10 of 17 on night 3. A stalled model was benched for 30 minutes and the crew moved on to the next one, including Gemini.
- About 2.6 h of this night went on waiting for a model to come back. Part of that was our own bug: after every model had failed, the Saboteur tried the same chain again, and a model that was out of quota for the day was still retried every 30 minutes. Fixed in [#33](https://github.com/NakulSingh156/saboteur/pull/33).

Fifth overnight run, [`runs/2026-12-22T13-32-20.309Z`](runs/2026-12-22T13-32-20.309Z/morning-report.md) (7.7 h, publishing on, NVIDIA and Gemini free tiers; Tirion estimates $1.31 at list prices; restarted by hand twice, so its longest hands-off stretch is 3.2 h):

- **19** bugs planted, **6** killed, **13** survived; **9** tests proved and published ([#19](https://github.com/NakulSingh156/ufo/pull/19)–[#27](https://github.com/NakulSingh156/ufo/pull/27)), the most of any night. [#26](https://github.com/NakulSingh156/ufo/pull/26) and [#27](https://github.com/NakulSingh156/ufo/pull/27) catch the same `parseHost` bug, written in two ways that the duplicate check does not recognise as one, so they stand for **8** different blind spots. For example:
  - A `+` in a path would silently become a space when decoded ([#21](https://github.com/NakulSingh156/ufo/pull/21)).
  - `isRelative` would call `foo/bar/../baz` relative, although it starts with neither `./` nor `../` ([#23](https://github.com/NakulSingh156/ufo/pull/23)).
  - `$URL.port` would be `"0"` instead of empty when the URL has no port ([#22](https://github.com/NakulSingh156/ufo/pull/22)).
- **Independent check (Stryker):** 82.20% → **83.58%** (+1.38 points: 14 more mutants killed) ([`judge.json`](runs/2026-12-22T13-32-20.309Z/judge.json)).
- All 9 were proved with the first test the Hunter finished. The other 4 survivors were given up after two tests each that did not catch the bug.
- In the description of [#25](https://github.com/NakulSingh156/ufo/pull/25) the model has the change backwards: the bug replaced `&&` with `||`, not the other way round. The diff and the test are correct.
- A hard night for the models: NVIDIA failed 28 of 31 calls (one of them stopped by hand at the first restart) and took 3.6 h doing so, and 15 of 39 cycles were lost to provider failures. The first restart (after 2.6 h) put Gemini first; the second moved to the fix for connection drops ([#39](https://github.com/NakulSingh156/saboteur/pull/39)). Both Gemini models were out of free quota by 00:56 IST, and nothing more was proved in the last 1.8 h.

**All runs together:** the crew planted **113** new bugs. ufo's own 489 tests missed **49** of them, and **32** now have a proved test. 13 of the 113 were repeats, and so were 2 of the 32. The 27 replays of past ufo fixes are left out here, but they are part of the numbers per run above.

With the tests from all 26 open crew PRs, ufo's Stryker score goes from **82.20%** to **87.61%** (+5.41 points: 55 more mutants caught, and `src/encoding.ts` reaches 100%). Measured on 23 Dec with the same judge ([`judge-all-prs.json`](runs/judge-all-prs.json)).

Known issues are tracked in [Issues](https://github.com/NakulSingh156/saboteur/issues).

## Run it

You need Node 22.18+, git, the `tirion` CLI signed in to a model provider, and a local clone of the target repo with its dependencies installed. It runs on Linux and macOS, and on Windows inside WSL2 (Ubuntu): nights 3 to 5 ran that way. Native Windows is not supported, because the crew relies on POSIX process groups and symlinked worktrees ([#4](https://github.com/NakulSingh156/saboteur/issues/4)).

```bash
git clone https://github.com/NakulSingh156/saboteur && cd saboteur
npm install
git clone https://github.com/NakulSingh156/ufo ../ufo && (cd ../ufo && pnpm install)

cp .env.example .env   # then set TARGET_REPO to the absolute path of ../ufo

npm run night          # start (or resume) a night
npm run viz            # watch it live, or replay a night, at http://localhost:4173/viz
npm run status         # where the current run is
npm run report <runId> # rebuild a morning report
npm run chart          # rebuild runs/learning-curve.svg (optional: <runId>="Label" ...)
npm run judge <runId>  # independent Stryker score of the target, without and with that run's proved tests
```

The default models need Tirion signed in to NVIDIA or Google. For another provider, set `SABOTEUR_MODELS` and `HUNTER_MODELS` in `.env` to a `provider:model` that your Tirion can use.

No keys at hand? `npm run viz` works right after `npm install` and replays our real nights.

### Pull the plug

`PUBLISH` is off by default, so this pushes nothing.

1. Start `npm run night`. The best moment is when it prints `mutant_survived` (about one bug in three gets that far): the Hunter is then at work for a few minutes. Any other moment works too.
2. Crash it: close the terminal window, or run `pkill -9 -f "src/cli.ts night"` in a second one.
3. Run `npm run status`. It shows the bug and the step it was on.
4. Run `npm run night` again. It logs `run_resumed` and carries on at that step. Finished steps are not done again; only the step that was cut off is.

### Settings

Main settings (all in `.env`; see [`.env.example`](.env.example) for the full list):

| Variable | Default | Meaning |
|---|---|---|
| `TARGET_REPO` | (required) | Absolute path of the target clone |
| `TARGET_TEST_CMD` | `["npx","vitest","run","--reporter=dot"]` | How the Referee runs the suite |
| `TARGET_FORMAT_CMD` | the target's `node_modules/.bin/prettier --write`, if installed | Formats each new test before the Publisher commits it, so it passes the target's lint. Empty turns it off |
| `SABOTEUR_MODELS` / `HUNTER_MODELS` | NVIDIA models, then Gemini | Comma-separated `provider:model` fallback chain per agent. A model that stalls (timeout, rate limit, overload) is skipped for 30 minutes, or for as long as the provider asks. |
| `TIRION_TIMEOUT_S` / `SABOTEUR_TIMEOUT_S` | 420 / same | Time limit per Tirion call; the Saboteur can have a shorter one |
| `MAX_CYCLES` / `MAX_HOURS` / `MAX_RUN_USD` | 50 / 8 / 2 | When the night stops |
| `PUBLISH` | off | Set to `1` to push branches and open PRs on the target |
| `SONAR_TARGET_PROJECT` / `SONAR_TOKEN` | (optional) | Let the Scout aim at SonarQube issues |
| `STATE_DIR` / `RUNS_DIR` | `./state` / `./runs` | Use absolute paths |

### Development

```bash
npm test           # vitest with coverage (lcov for SonarQube)
npm run typecheck  # tsc --noEmit
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the type check, the tests with coverage and the SonarQube Cloud scan on every push to `main` and on every PR. The quality gate on `main` must pass. The scan covers `src/`; the browser code in `viz/` is outside it, and its logic (`viz/night.js`) is tested in `test/night.test.ts`.

The live view uses the fonts Chakra Petch and Geist Mono, both under the SIL Open Font License (texts in [`viz/fonts/`](viz/fonts/)).

## How we used the sponsor tools

- **Tirion** wrote the agent code from the build spec in [`docs/SPEC.md`](docs/SPEC.md) and the task prompts in [`tasks/`](tasks/). It is also used *inside* the crew: the Saboteur and the Hunter are headless Tirion sessions.
- **Omega** runs the crew: every Tirion call is a supervised Omega subagent session with a persistent session store, so every call can be audited after a crash and stale sessions are cleaned up on restart. Resuming the night itself uses the crew's own checkpoint file.
- **SonarQube Cloud** scans both repos. The Scout reads open issues through the Web API to decide where to attack, and the quality gate on `main` is kept green.

## AI tools used

- **Tirion** (Sonar): the main builder of all the code in `src/` and `test/`, and the model runner inside the crew. Models, free tiers only: NVIDIA-hosted models (Qwen, MiniMax, Kimi) by default, with Google Gemini flash as the fallback.
- **Omega** (Future AGI): agent runtime and supervisor.
- **Claude** (Anthropic): helper for the build spec, code review, testing and bug reports, and for drafting this README and the demo script. One exception to "Tirion writes the code": the model cooldown in [`src/tirion.ts`](src/tirion.ts) ([#17](https://github.com/NakulSingh156/saboteur/pull/17)) was written by Claude, because on 21 Dec the NVIDIA models Tirion runs on were too degraded to use (over 10 minutes for a one-character edit). The same goes for the Prettier default for `TARGET_FORMAT_CMD` ([#23](https://github.com/NakulSingh156/saboteur/pull/23)) and the duplicate-mutant check ([#24](https://github.com/NakulSingh156/saboteur/pull/24)) on 22 Dec, when Kimi and MiniMax stalled on NVIDIA, Qwen kept sending broken tool calls, and Gemini had used its free daily quota. In the full check of the project on 22 Dec, Tirion wrote [#28](https://github.com/NakulSingh156/saboteur/pull/28), [#29](https://github.com/NakulSingh156/saboteur/pull/29), [#30](https://github.com/NakulSingh156/saboteur/pull/30) and [#31](https://github.com/NakulSingh156/saboteur/pull/31); Claude wrote the night-loop fixes ([#32](https://github.com/NakulSingh156/saboteur/pull/32)), the clean-up ([#35](https://github.com/NakulSingh156/saboteur/pull/35)), the stopping of leftover model calls ([#37](https://github.com/NakulSingh156/saboteur/pull/37)), the handling of work a model commits ([#38](https://github.com/NakulSingh156/saboteur/pull/38)) and the retry after a connection drop ([#39](https://github.com/NakulSingh156/saboteur/pull/39)), the live view with its step recording ([`viz/`](viz/), [`src/viz/`](src/viz/), [`src/trace.ts`](src/trace.ts); [#41](https://github.com/NakulSingh156/saboteur/pull/41), [#42](https://github.com/NakulSingh156/saboteur/pull/42)), and corrected and finished Tirion's drafts of [#33](https://github.com/NakulSingh156/saboteur/pull/33) and [#34](https://github.com/NakulSingh156/saboteur/pull/34). On 23 Dec Tirion wrote [#46](https://github.com/NakulSingh156/saboteur/pull/46), [#48](https://github.com/NakulSingh156/saboteur/pull/48) and the restart fix in [#49](https://github.com/NakulSingh156/saboteur/pull/49); Claude corrected the tests of #49.

## Repo layout

```
src/            the crew (agents/, loop, checkpoint, memory, ledger, git, sonar, tirion, cli)
viz/            the live view's page: plain JavaScript and canvas, no libraries
test/           vitest unit tests for every module (no network, no real tirion)
runs/           overnight logs, morning reports and proven tests (committed)
docs/SPEC.md    the build spec Tirion worked from
tasks/          Tirion task prompts for the build
omega.*.json    Omega agent, workflow and eval specs (from omega init)
```

## License

MIT, see [LICENSE](LICENSE).
