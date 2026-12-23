# Demo script (3 minutes)

Target length: 2:50, to leave margin under the 3-minute limit. Record at 1080p with a large terminal font (18 pt or more).
Tabs to have open before recording: a terminal in `~/saboteur`, the live view (`npm run viz`, then http://localhost:4173/viz), the README, the morning report, one crew PR on `ufo`, and the SonarQube project page.

| Time | Section | On screen | Say (roughly) |
|---|---|---|---|
| 0:00–0:20 | **Problem** | A green test run on `ufo`: `489 passed`. | "This library has 489 passing tests. Green CI says the code is safe. But how many bugs could slip past these tests without anyone noticing? We built a night crew that finds out." |
| 0:20–0:45 | **The crew** | The live view on night 5. Press `E` to take the building apart, then `E` again. Or press `T` for the guided tour and talk over it (75 s, so speed it up or cut). | "Every night a Scout picks a file using SonarQube issues and what it learned on earlier nights. The Saboteur has Tirion plant one small, realistic bug. The Referee runs the tests: if they still pass, we found a blind spot. The Hunter has Tirion write a test that catches it, and the Prover checks that the test fails on the bug and passes on clean main. Omega supervises every step." |
| 0:45–1:00 | **Tirion built it** | `git log --oneline` scrolling; `tasks/` prompts; `docs/SPEC.md`. | "Tirion wrote this code from our spec, task by task. It also runs inside the crew: the Saboteur and the Hunter are headless Tirion sessions." |
| 1:00–1:45 | **Live cycle** | `npm run night` with `MAX_CYCLES=2` (speed up the wait 4–8×). Record the live view: it follows the run by itself. Click the Saboteur's floor twice after the bug is planted to show the diff. | "Here it picks `src/url.ts`… plants a one-character change… and all 489 tests still pass. That's a silent bug. Now the Hunter writes a test… and the Prover confirms it fails on the bug and passes on main." |
| 1:45–2:15 | **Pull the plug** | Start `npm run night`. When `mutant_survived` or `hunter_attempt` appears, kill the process (see note below). Run `npm run status`, then `npm run night` again. In the live view every light goes out ("Process stopped"), then the log says "picked up again from the checkpoint". Show **the same mutant id** in the terminal. | "What if the machine dies mid-job? Let's kill it right now… Restart, and it picks up the same mutant in the same phase. No work repeated." |
| 2:15–2:40 | **Morning report** | `runs/<night>/morning-report.md`, then one crew PR on `ufo` showing the proof table. | "In the morning you get this: 5 silent ways your code could break, each with a proven test, and a PR ready to merge. Test-suite strength on this night: 64.5%." |
| 2:40–2:50 | **Quality + close** | SonarQube project page with the gate **Passed**; `runs/` folder with the overnight log. | "SonarQube's quality gate is green on main, and the crew ran unattended overnight; every event is in `runs/`. Saboteur: it breaks your code at night so your users don't find out during the day." |

## Recording notes

- **No live cycle to show?** Pick the night of 22 Dec in the live view and press `T`, or drag the time line to a tall bar and press Space. Say on camera that it is a replay of a real night.

- **Which kill to use for pull-the-plug:** both work now. Ctrl+C (or SIGTERM) finishes the current phase, logs `run_stopped` and keeps the checkpoint, so `npm run night` resumes the same run. A hard kill (`kill -9 <pid>` from a second terminal, or closing the terminal window) shows the harder case: the process dies mid-phase and the restart resumes from the last saved phase.
- Find the pid with `pgrep -f "tsx src/cli.ts night"`.
- Before the live cycle, check the model quota (Gemini's free tier is about 20 requests a day per model). A rate-limit error on camera wastes time; record the live part right after the daily reset.
- If a live cycle gets killed by the tests (no survivor), cut it and use a recorded one. The Referee's verdict depends on the bug the model chooses.
- Keep `.env` and any terminal that shows keys off screen.
