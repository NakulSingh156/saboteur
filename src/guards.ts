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
  const files = new Set<string>();
  let added = 0;
  let removed = 0;
  let currentFile: string | null = null;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const parts = line.split(' ');
      if (parts.length >= 4) {
        let bFile = parts[3];
        if (bFile.startsWith('b/')) bFile = bFile.substring(2);
        if (bFile !== '/dev/null') currentFile = bFile;
      }
    } else if (line.startsWith('+++ ')) {
      let f = line.substring(4).trim();
      if (f.startsWith('b/')) f = f.substring(2);
      if (f !== '/dev/null' && f !== '') {
        currentFile = f;
      }
    }

    if (currentFile && currentFile !== '/dev/null') {
      files.add(currentFile);
    }

    if (line.startsWith('+') && !line.startsWith('+++')) added++;
    if (line.startsWith('-') && !line.startsWith('---')) removed++;
  }
  return { files: [...files], added, removed };
}

export function checkMutantDiff(diff: string, srcDir: string, maxChangedLines: number = 12): DiffCheck {
  if (!diff.trim()) return { ok: false, reason: 'empty diff', files: [], addedLines: 0, removedLines: 0 };
  const { files, added, removed } = parseUnifiedDiff(diff);
  if (files.length !== 1) return { ok: false, reason: 'Must touch exactly one file', files, addedLines: added, removedLines: removed };
  const file = files[0];
  const normalizedSrcDir = srcDir.endsWith('/') ? srcDir : `${srcDir}/`;
  if (!file.startsWith(normalizedSrcDir)) return { ok: false, reason: 'File outside srcDir', files, addedLines: added, removedLines: removed };
  if (file.includes('.test.') || file.includes('.spec.') || file.includes('/test/')) return { ok: false, reason: 'File is a test file', files, addedLines: added, removedLines: removed };
  if (added + removed > maxChangedLines) return { ok: false, reason: 'Too many changes', files, addedLines: added, removedLines: removed };
  return { ok: true, files, addedLines: added, removedLines: removed };
}

export function checkHunterTest(code: string, srcDir: string): { ok: boolean; reason?: string } {
  if (!code.includes('import')) return { ok: false, reason: 'Missing imports' };
  if (!code.includes('from "vitest"') && !code.includes("from 'vitest'")) return { ok: false, reason: 'Must import from "vitest"' };
  if (!code.includes('expect(')) return { ok: false, reason: 'Missing expect' };
  if (code.includes('.skip') || code.includes('.only') || code.includes('.todo')) return { ok: false, reason: 'Test modifier used' };
  if (code.includes('process.exit')) return { ok: false, reason: 'process.exit used' };
  if (code.includes('fetch(') || code.includes('http://') || code.includes('https://') || code.includes('node:http')) return { ok: false, reason: 'Network or http used' };
  
  // Relative imports must go through srcDir
  const importRegex = /from\s+['"](\.\.?\/[^'"]+)['"]/g;
  let match;
  while ((match = importRegex.exec(code)) !== null) {
    const importPath = match[1];
    if (!importPath.includes(srcDir)) {
      return { ok: false, reason: `Relative import '${importPath}' does not go through ${srcDir}` };
    }
  }

  return { ok: true };
}

export function mutantId(file: string, diff: string): string {
  return crypto.createHash('sha1').update(file + diff).digest('hex').substring(0, 10);
}
