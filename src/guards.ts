import crypto from 'node:crypto';

export interface DiffCheck {
  ok: boolean;
  reason?: string;
  files: string[];
  addedLines: number;
  removedLines: number;
}

export function parseUnifiedDiff(diff: string): { files: string[]; added: number; removed: number } {
  const lines = diff.split('\n');
  const files: string[] = [];
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.startsWith('+++ ')) files.push(line.substring(4));
    if (line.startsWith('+') && !line.startsWith('+++')) added++;
    if (line.startsWith('-') && !line.startsWith('---')) removed++;
  }
  return { files: [...new Set(files)], added, removed };
}

export function checkMutantDiff(diff: string, srcDir: string, maxChangedLines: number = 12): DiffCheck {
  const { files, added, removed } = parseUnifiedDiff(diff);
  if (files.length !== 1) return { ok: false, reason: 'Must touch exactly one file', files, addedLines: added, removedLines: removed };
  const file = files[0];
  if (!file.startsWith(srcDir)) return { ok: false, reason: 'File outside srcDir', files, addedLines: added, removedLines: removed };
  if (file.includes('.test.') || file.includes('.spec.') || file.includes('/test/')) return { ok: false, reason: 'File is a test file', files, addedLines: added, removedLines: removed };
  if (added + removed > maxChangedLines) return { ok: false, reason: 'Too many changes', files, addedLines: added, removedLines: removed };
  return { ok: true, files, addedLines: added, removedLines: removed };
}

export function checkHunterTest(code: string, srcDir: string): { ok: boolean; reason?: string } {
  if (!code.includes('import')) return { ok: false, reason: 'Missing imports' };
  if (!code.includes('expect(')) return { ok: false, reason: 'Missing expect' };
  if (code.includes('.skip') || code.includes('.only')) return { ok: false, reason: 'Test modifier used' };
  return { ok: true };
}

export function mutantId(file: string, diff: string): string {
  return crypto.createHash('sha1').update(file + diff).digest('hex').substring(0, 10);
}
