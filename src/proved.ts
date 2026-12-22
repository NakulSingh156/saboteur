import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface ProvedDiff {
  id: string;
  diff: string;
}

/**
 * Every proved mutant diff saved so far, across all nights
 * (`<runsDir>/<runId>/proved/<id>.diff`). Missing folders are skipped.
 */
export async function loadProvedDiffs(runsDir: string): Promise<ProvedDiff[]> {
  let runs: string[];
  try {
    runs = await readdir(runsDir);
  } catch {
    return [];
  }
  const out: ProvedDiff[] = [];
  for (const run of runs.sort((a, b) => a.localeCompare(b))) {
    const dir = join(runsDir, run, 'proved');
    let files: string[];
    try {
      files = await readdir(dir);
    } catch {
      continue;
    }
    for (const f of files.sort((a, b) => a.localeCompare(b))) {
      if (!f.endsWith('.diff')) continue;
      out.push({ id: f.slice(0, -'.diff'.length), diff: await readFile(join(dir, f), 'utf8') });
    }
  }
  return out;
}
