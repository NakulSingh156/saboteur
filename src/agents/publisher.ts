import { Mutant } from './saboteur.js';
import { Proof } from './prover.js';
import { Exec } from '../exec.js';
import { Git } from '../git.js';
import { Config } from '../config.js';
import fs from 'fs';
import path from 'path';
import os from 'os';

export function shortTitle(text: string, max: number): string {
  // Take the first sentence (up to the first ". " or end)
  const firstSentenceEnd = text.indexOf('. ');
  const firstSentence = firstSentenceEnd >= 0 ? text.slice(0, firstSentenceEnd + 1) : text;

  // Collapse whitespace and trim
  let result = firstSentence.replace(/\s+/g, ' ').trim();

  // If longer than max, cut at the last space at or before max
  if (result.length > max) {
    const cutIndex = result.lastIndexOf(' ', max);
    if (cutIndex > 0) {
      result = result.slice(0, cutIndex);
    } else {
      result = result.slice(0, max);
    }
    // Strip trailing punctuation/commas
    result = result.replace(/[.,;:,\s]+$/, '');
    // Append ellipsis
    result += '\u2026';
  }

  // Never end with a space
  return result.trimEnd();
}

function ensureTrailingNewline(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  if (!content.endsWith('\n')) {
    fs.writeFileSync(filePath, content + '\n');
  } else if (content.endsWith('\n\n')) {
    // Ensure exactly one trailing newline
    const trimmed = content.replace(/\n+$/, '\n');
    fs.writeFileSync(filePath, trimmed);
  }
}

function parseOriginOwnerRepo(originUrl: string): string | null {
  // https://github.com/owner/repo.git
  // git@github.com:owner/repo.git
  // git@github.com:owner/repo
  const httpsMatch = originUrl.match(/https:\/\/github\.com\/([^\/]+)\/([^\/?#]+?)(?:\.git)?$/);
  if (httpsMatch) {
    return `${httpsMatch[1]}/${httpsMatch[2]}`;
  }
  const sshMatch = originUrl.match(/git@github\.com:([^\/]+)\/([^\/?#]+?)(?:\.git)?$/);
  if (sshMatch) {
    return `${sshMatch[1]}/${sshMatch[2]}`;
  }
  return null;
}

export function prBody(m: Mutant, proof: Proof, runId: string, testPath: string): string {
  const summary = m.description;
  const passRow = proof.passesOnMain ? '\u2705' : '\u274C';
  const failRow = proof.failsOnMutant ? '\u2705' : '\u274C';
  const suiteRow = proof.suiteGreenOnMain ? '\u2705' : '\u274C';
  return `# Saboteur mutant ${m.id}

${summary}

## Proof

\`\`\`diff
${m.diff}
\`\`\`

| Check | Result |
|-------|--------|
| Passes on main | ${passRow} |
| Fails with the bug | ${failRow} |
| Full suite green on main | ${suiteRow} |

## Test
\`${testPath}\`

Covers: \`${m.file}\`

## Run
${runId}

Opened by Saboteur, an overnight mutation-testing crew (Tirion + Omega). This PR only adds a test.`;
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

  if (!deps.cfg.targetPrRepo) {
    return { skipped: "TARGET_PR_REPO not configured" };
  }

  const branch = `saboteur/${m.id}`;

  // Get origin
  const originResult = await deps.exec('git', ['remote', 'get-url', 'origin'], { cwd: mainWt });
  if (originResult.code !== 0) {
    return { skipped: `git remote get-url origin failed: ${originResult.stderr.slice(-300)}` };
  }
  const origin = originResult.stdout.trim();

  // Parse owner/repo from origin
  const originOwnerRepo = parseOriginOwnerRepo(origin);
  if (!originOwnerRepo) {
    return { skipped: `origin ${origin} is not a valid GitHub URL` };
  }

  // Check if origin matches targetPrRepo
  if (originOwnerRepo !== deps.cfg.targetPrRepo) {
    return { skipped: `origin ${originOwnerRepo} is not TARGET_PR_REPO ${deps.cfg.targetPrRepo}` };
  }

  // Create branch
  const checkoutResult = await deps.exec('git', ['checkout', '-b', branch], { cwd: mainWt });
  if (checkoutResult.code !== 0) {
    return { skipped: `git checkout -b failed: ${checkoutResult.stderr.slice(-300)}` };
  }

  // Ensure test file ends with exactly one newline
  ensureTrailingNewline(path.join(mainWt, testPath));

  // Run format command if configured
  if (deps.cfg.targetFormatCmd) {
    const formatResult = await deps.exec(deps.cfg.targetFormatCmd[0], deps.cfg.targetFormatCmd.slice(1).concat(testPath), { cwd: mainWt });
    if (formatResult.code !== 0) {
      return { skipped: `format failed: ${formatResult.stderr.slice(-300)}` };
    }
  }

  // Add test file
  const addResult = await deps.exec('git', ['add', testPath], { cwd: mainWt });
  if (addResult.code !== 0) {
    return { skipped: `git add failed: ${addResult.stderr.slice(-300)}` };
  }

  // Commit test file
  const shortDesc = shortTitle(m.description, 50);
  const commitMsg = `test: cover ${shortDesc} (saboteur ${m.id})`;
  const commitResult = await deps.exec('git', ['commit', '-m', commitMsg], { cwd: mainWt });
  if (commitResult.code !== 0) {
    return { skipped: `git commit failed: ${commitResult.stderr.slice(-300)}` };
  }

  // Push
  const pushResult = await deps.exec('git', ['push', 'origin', branch], { cwd: mainWt });
  if (pushResult.code !== 0) {
    return { skipped: `git push failed: ${pushResult.stderr.slice(-300)}` };
  }

  // PR
  const tmpBody = path.join(os.tmpdir(), `saboteur-pr-${m.id}.md`);
  fs.writeFileSync(tmpBody, prBody(m, proof, runId, testPath));

  const title = `Add test: ${shortTitle(m.description, 60)}`;
  const prResult = await deps.exec('gh', [
    'pr', 'create',
    '--repo', deps.cfg.targetPrRepo,
    '--base', 'main',
    '--head', branch,
    '--title', title,
    '--body-file', tmpBody
  ], { cwd: mainWt });

  if (prResult.code !== 0) {
    return { skipped: `gh pr create failed: ${prResult.stderr.slice(-300)}` };
  }

  const url = prResult.stdout.trim().split('\n').pop();
  return { url };
}