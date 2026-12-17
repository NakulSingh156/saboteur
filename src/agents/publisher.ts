import { Mutant } from './saboteur.js';
import { Proof } from './prover.js';
import { Exec } from '../exec.js';
import { Git } from '../git.js';
import { Config } from '../config.js';
import fs from 'fs';
import path from 'path';
import os from 'os';

export function prBody(m: Mutant, proof: Proof, runId: string): string {
  return `
# Saboteur mutant ${m.id}

${m.description}

## Proof
${"No proof description"}

## Test
${"No test path"}

## Run
${runId}
`;
}

export async function publish(
  deps: { exec: Exec; git: Git; cfg: Config },
  mainWt: string,
  m: Mutant,
  testPath: string,
  proof: Proof,
  runId: string
): Promise<{ url?: string; skipped?: string }> {
  if (!deps.cfg.publish) {
    return { skipped: "PUBLISH not set" };
  }

  const branch = `saboteur/${m.id}`;
  
  // Get origin
  const origin = (await deps.exec('git', ['remote', 'get-url', 'origin'], { cwd: mainWt })).stdout.trim();
  
  // Create branch
  await deps.exec('git', ['checkout', '-b', branch], { cwd: mainWt });
  
  // Commit test file
  await deps.exec('git', ['add', testPath], { cwd: mainWt });
  await deps.exec('git', ['commit', '-m', `test: catch ${m.description} (saboteur ${m.id})`], { cwd: mainWt });
  
  // Push
  await deps.exec('git', ['push', 'origin', branch], { cwd: mainWt });
  
  // PR
  const tmpBody = path.join(os.tmpdir(), `saboteur-pr-${m.id}.md`);
  fs.writeFileSync(tmpBody, prBody(m, proof, runId));
  
  const { stdout } = await deps.exec('gh', [
    'pr', 'create',
    '--repo', origin,
    '--base', 'main',
    '--head', branch,
    '--title', `Fix: ${m.description}`,
    '--body-file', tmpBody
  ], { cwd: mainWt });
  
  const url = stdout.trim().split('\n').pop();
  return { url };
}
