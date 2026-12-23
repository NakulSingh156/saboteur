// Every part of the system, as it exists in the code. `inner` lists what is
// inside a part; `draw` is that thing as boxes, lines and lamps in room units.
// Rooms are 10 by 10 and 4 high, with the origin in the middle of the floor.

const box = (x, y, z, w, d, h) => ({ box: [x, y, z, w, d, h] });
const line = (...pts) => ({ line: pts });
const lamps = (axis, x, y, z, cols, rows, gapH, gapV, size) => ({ lamps: { axis, x, y, z, cols, rows, gapH, gapV, size } });
const dial = (axis, x, y, z, r) => ({ dial: { axis, x, y, z, r } });
const gate = (x, y) => [box(x, y, 0, 0.35, 0.35, 2.2), box(x, y + 2, 0, 0.35, 0.35, 2.2), box(x, y, 2.2, 0.35, 2.35, 0.3)];
const desk = (x, y) => [box(x, y, 0, 2.6, 1.6, 0.9), box(x + 0.5, y + 0.3, 0.9, 1.5, 0.25, 1), box(x + 0.4, y + 0.85, 0.9, 1.6, 0.5, 0.1)];

export const FLOORS = [
  {
    id: 'storage', name: 'Storage', h: 3.2,
    what: 'Files on disk. After a crash the crew reads the checkpoint and carries on with the same bug.',
    tech: 'JSON and JSONL files', src: 'src/checkpoint.ts',
    short: 'where the night is saved',
    inner: [
      { name: 'Checkpoint', note: 'the step the crew is on', src: 'src/checkpoint.ts' },
      { name: 'Memory', note: 'what worked, file by file', src: 'src/memory.ts' },
      { name: 'Run log', note: 'events.jsonl', src: 'src/runlog.ts' },
      { name: 'Proved tests', note: 'the test and its bug', src: 'src/proved.ts' },
      { name: 'Morning report', note: 'written when the night ends', src: 'src/report.ts' },
    ],
  },
  {
    id: 'publisher', n: 6, name: 'Publisher', h: 4,
    what: 'Opens a pull request on ufo with the new test and the proof that it works.',
    tech: 'git and the GitHub CLI', src: 'src/agents/publisher.ts',
    short: 'opens the pull request',
    inner: [
      { name: 'Right repo?', note: 'stops if the remote is not ours', src: 'src/agents/publisher.ts', draw: gate(-3.6, -3.4) },
      { name: 'Already open?', note: 'never opens the same one twice', src: 'src/agents/publisher.ts', draw: [box(0.2, -4.2, 0, 3.8, 1, 2.4), lamps('y', 0.6, -3.2, 0.5, 6, 3, 0.55, 0.65, 0.3)] },
      { name: 'Branch and commit', note: 'only the test file', src: 'src/agents/publisher.ts', draw: [box(1, -0.8, 0, 3, 2.2, 1.1), box(1.4, -0.4, 1.1, 2.2, 1.4, 0.5), line([1.2, 0.3, 1.9], [3.8, 0.3, 1.9])] },
      { name: 'Pull request', note: 'with the proof table', src: 'src/agents/publisher.ts', draw: [box(-1.8, 1.8, 0, 2.6, 2.2, 0.8), box(-1.5, 2.1, 0.8, 2, 1.5, 0.15), box(-1.4, 2.2, 0.95, 1.8, 1.3, 0.15)] },
    ],
  },
  {
    id: 'prover', n: 5, name: 'Prover', h: 4,
    what: 'Three checks decide if the new test is worth keeping. All three must hold.',
    tech: 'vitest in the clean copy of ufo', src: 'src/agents/prover.ts',
    short: 'checks the test really works',
    inner: [
      { name: 'Passes on correct code', note: 'check 1', src: 'src/agents/prover.ts', draw: [box(-4, -2, 0, 1.9, 1.9, 1.3), dial('y', -3.05, -0.08, 0.7, 0.42), box(-3.4, -1.4, 1.3, 0.7, 0.7, 0.8)] },
      { name: 'Fails with the bug in', note: 'check 2', src: 'src/agents/prover.ts', draw: [box(-1, -1, 0, 1.9, 1.9, 1.3), dial('y', -0.05, 0.92, 0.7, 0.42), box(-0.4, -0.4, 1.3, 0.7, 0.7, 0.8)] },
      { name: 'All of ufo’s tests pass', note: 'check 3', src: 'src/agents/prover.ts', draw: [box(2, 0, 0, 1.9, 1.9, 1.3), dial('y', 2.95, 1.92, 0.7, 0.42), box(2.6, 0.6, 1.3, 0.7, 0.7, 0.8)] },
    ],
  },
  {
    id: 'hunter', n: 4, name: 'Hunter', h: 4,
    what: 'Asks a model to write one test that catches the bug the other tests missed.',
    tech: 'Tirion CLI', src: 'src/agents/hunter.ts',
    short: 'writes a test that catches it',
    inner: [
      { name: 'First try', note: 'sees the bug and its description', src: 'src/agents/hunter.ts', draw: desk(-3.8, -3.6) },
      { name: 'Second try', note: 'also told why the first one failed', src: 'src/agents/hunter.ts', draw: desk(0.8, -3.6) },
      { name: 'Rules check', note: 'one new file, real assertions', src: 'src/guards.ts', draw: gate(-2.4, -0.4) },
      { name: 'Test file', note: 'test/saboteur/', src: 'src/agents/hunter.ts', draw: [box(1.2, 0.8, 0, 2.2, 2.2, 0.8), box(1.6, 1.2, 0.8, 1.4, 1.4, 0.12), line([1.8, 1.5, 0.94], [2.8, 1.5, 0.94]), line([1.8, 1.9, 0.94], [2.8, 1.9, 0.94]), line([1.8, 2.3, 0.94], [2.4, 2.3, 0.94])] },
    ],
  },
  {
    id: 'referee', n: 3, name: 'Referee', h: 4,
    what: 'Runs ufo’s own tests on the copy with the bug. If they all still pass, that is a blind spot.',
    tech: 'vitest, 489 tests', src: 'src/agents/referee.ts',
    short: 'do ufo’s tests notice?',
    inner: [
      { name: 'ufo’s 489 tests', note: 'run on the copy with the bug', src: 'src/agents/referee.ts', draw: [box(-4.4, -4, 0, 0.6, 7.4, 2.9), lamps('x', -3.8, -3.6, 0.35, 18, 7, 0.38, 0.35, 0.16)] },
      { name: 'Verdict', note: 'caught, missed or broken', src: 'src/agents/referee.ts', draw: [box(-0.4, -0.6, 0, 3.4, 1.8, 1), dial('y', 0.3, 1.22, 0.5, 0.32), dial('y', 1.3, 1.22, 0.5, 0.32), dial('y', 2.3, 1.22, 0.5, 0.32), box(0.6, -0.2, 1, 1.4, 0.8, 0.5)] },
      { name: 'Time limit', note: 'a stuck test counts as caught', src: 'src/agents/referee.ts', draw: [line([3, -3.4, 0], [3, -3.4, 1.9]), dial('y', 3, -3.4, 2.35, 0.5)] },
    ],
  },
  {
    id: 'saboteur', n: 2, name: 'Saboteur', h: 4,
    what: 'Asks a model to plant one small, realistic bug in a throwaway copy of ufo.',
    tech: 'Tirion CLI', src: 'src/agents/saboteur.ts',
    short: 'plants one small bug',
    inner: [
      { name: 'The request', note: 'says which tricks failed before', src: 'src/agents/saboteur.ts', draw: [box(-4, -3.8, 0, 1.8, 1.6, 1.3), box(-3.8, -3.6, 1.3, 1.4, 1.2, 0.12), line([-3.6, -3.2, 1.45], [-2.7, -3.2, 1.45]), line([-3.6, -2.9, 1.45], [-3, -2.9, 1.45])] },
      { name: 'The bug', note: 'one small change in one file', src: 'src/agents/saboteur.ts', draw: [box(-1.2, -1, 0, 4.4, 2.2, 1.1), { bug: [1, 0.1, 1.1] }, box(-0.9, -0.7, 1.1, 0.7, 0.4, 0.3)] },
      { name: 'Size check', note: '12 changed lines at most', src: 'src/guards.ts', draw: gate(-3.4, 1) },
      { name: 'Repeat check', note: 'skips bugs already proved', src: 'src/guards.ts', draw: [box(1.4, -4.3, 0, 2.9, 0.9, 2.3), lamps('y', 1.7, -3.4, 0.4, 5, 3, 0.5, 0.62, 0.28)] },
    ],
  },
  {
    id: 'scout', n: 1, name: 'Scout', h: 4,
    what: 'Scores ufo’s files and picks the one where a bug is most likely to slip past the tests.',
    tech: 'TypeScript, no model', src: 'src/agents/scout.ts',
    short: 'picks a file to attack',
    inner: [
      { name: 'File sizes', note: 'longer files score higher', src: 'src/agents/scout.ts', draw: [box(-4.3, -3.8, 0, 0.9, 5, 2.6), lamps('x', -3.4, -3.5, 0.4, 9, 4, 0.52, 0.55, 0.3)] },
      { name: 'Open issues', note: 'from SonarQube Cloud', src: 'src/sonar.ts', draw: [box(-1.8, -4.4, 0.7, 3, 0.25, 1.8), line([-1.4, -4.12, 2.1], [0.8, -4.12, 2.1]), line([-1.4, -4.12, 1.7], [0.4, -4.12, 1.7]), line([-1.4, -4.12, 1.3], [0.6, -4.12, 1.3])] },
      { name: 'Past fixes', note: 'every third bug undoes an old fix', src: 'src/agents/scout.ts', draw: [box(2.4, -4.2, 0, 1.7, 1.5, 0.7), box(2.5, -4.1, 0.7, 1.5, 1.3, 0.6), box(2.6, -4, 1.3, 1.3, 1.1, 0.5)] },
      { name: 'Score', note: 'size, issues and past misses', src: 'src/agents/scout.ts', draw: [line([1, 0.6, 0], [1.6, 0.9, 1.6]), line([2.4, 0.4, 0], [1.6, 0.9, 1.6]), line([1.8, 2, 0], [1.6, 0.9, 1.6]), { tube: [[0.7, 0, 1.2], [3, 2.3, 2.4], 0.32] }] },
    ],
  },
  {
    id: 'loop', name: 'Night loop', h: 3, roof: true,
    what: 'Runs the night: one bug at a time, from Scout to Publisher, until a limit is reached.',
    tech: 'Node.js and TypeScript', src: 'src/loop.ts',
    short: 'one bug at a time, all night',
    inner: [
      { name: 'Limits', note: 'bugs, hours and money', src: 'src/ledger.ts', draw: [box(-3.8, 0.6, 0, 1.6, 2.4, 1.3), dial('x', -2.18, 1.2, 0.7, 0.4), dial('x', -2.18, 2.4, 0.7, 0.4)] },
      { name: 'Winch', note: 'moves the bug to the next agent', src: 'src/loop.ts', draw: [box(-4, 3.2, 0, 3, 1.4, 0.5), { tube: [[-3.8, 3.9, 0.95], [-1.3, 3.9, 0.95], 0.42] }] },
      { name: 'Clean stop', note: 'finishes the step, then saves', src: 'src/cli.ts', draw: [box(1.8, 1.4, 0, 1.4, 1.2, 0.5), line([2.5, 2, 0.5], [2.9, 2, 1.6])] },
      { name: 'Clock', note: 'the time of what you see', src: 'src/loop.ts', draw: [box(-1.4, -3.6, 0, 3.6, 3.2, 2.9), { clock: [0.4, -0.38, 1.6, 1.05] }] },
    ],
  },
];

export const BLOCKS = [
  {
    id: 'sonar', name: 'SonarQube Cloud', at: [-13.5, -28.5], size: [5, 5], outside: true, label: 'above',
    what: 'Lists open issues in ufo’s code. The Scout sends bugs where the code is already weak.',
    tech: 'SonarQube Cloud web API', src: 'src/sonar.ts', short: 'open issues per file',
    storeys: [{ h: 3.4, name: 'Quality gate', note: 'read on demand' }, { h: 4.6, name: 'Open issues', note: 'counted per file' }],
  },
  {
    id: 'runner', name: 'Tirion + Omega', at: [3, -13.2], size: [6.4, 6.4], label: 'above',
    what: 'Every model call goes through here. Tirion does the coding work, Omega starts it, watches it and stops it if it hangs.',
    tech: 'Tirion CLI under an Omega supervisor', src: 'src/tirion.ts', short: 'runs and watches the models',
    storeys: [{ h: 1.6, name: 'Time limit', note: 'then the next model' }, { h: 1.6, name: 'Rest list', note: 'failed models wait' }, { h: 1.8, name: 'Omega supervisor', note: 'one process per call' }],
  },
  {
    id: 'gemini', name: 'Gemini', at: [-1.5, -28.5], size: [5, 5], outside: true, label: 'above',
    what: 'Google’s small models. They write the bugs and the tests.',
    tech: 'Google AI API', src: 'src/tirion.ts', short: 'writes bugs and tests',
    storeys: [{ h: 6, name: '3.5 Flash-Lite', note: 'second in line' }, { h: 6, name: '3.1 Flash-Lite', note: 'asked first' }],
  },
  {
    id: 'nvidia', name: 'NVIDIA', at: [9.5, -27], size: [5.4, 5.4], outside: true, label: 'above',
    what: 'Free models hosted by NVIDIA. The crew’s backup when Gemini is out of quota.',
    tech: 'NVIDIA NIM API', src: 'src/tirion.ts', short: 'the backup models',
    storeys: [{ h: 2.6, name: 'Kimi', note: '' }, { h: 2.6, name: 'MiniMax', note: '' }, { h: 2.6, name: 'Qwen', note: '' }],
  },
  {
    id: 'ufo-clean', name: 'ufo, correct', at: [13.6, -7], size: [4.6, 4.6], label: 'below',
    what: 'A copy of ufo without the bug. New tests must pass here.',
    tech: 'git worktree', src: 'src/git.ts', short: 'copy without the bug',
    storeys: [{ h: 1.4, name: 'Source', note: 'as on main' }, { h: 1.4, name: 'Tests', note: 'plus the new one' }],
  },
  {
    id: 'ufo-bug', name: 'ufo, with the bug', at: [13.6, 2.6], size: [4.6, 4.6], label: 'below',
    what: 'A throwaway copy of ufo with the bug in it. It never leaves this computer.',
    tech: 'git worktree', src: 'src/git.ts', short: 'copy with the bug',
    storeys: [{ h: 1.4, name: 'Source', note: 'one small bug' }, { h: 1.4, name: 'Tests', note: 'ufo’s own 489' }],
  },
  {
    id: 'github', name: 'GitHub', at: [-2.6, 20.6], size: [5.4, 5.4], outside: true, label: 'below',
    what: 'Where a person reads the pull request and decides. The crew never merges.',
    tech: 'GitHub CLI', src: 'src/agents/publisher.ts', short: 'a person reviews the test',
    storeys: [{ h: 2.2, name: 'Branches', note: 'one per bug' }, { h: 2.6, name: 'Pull requests', note: 'one per proved test' }],
  },
];

// Wires between buildings. The lift shaft joins the floors, the roof and storage.
export const WIRES = [
  ['scout', 'sonar'], ['saboteur', 'runner'], ['hunter', 'runner'], ['runner', 'gemini'], ['runner', 'nvidia'],
  ['saboteur', 'ufo-bug'], ['referee', 'ufo-bug'], ['prover', 'ufo-clean'], ['publisher', 'github'],
];

export const PARTS = new Map([...FLOORS, ...BLOCKS].map((p) => [p.id, p]));
