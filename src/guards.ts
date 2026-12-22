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

/**
 * The lines a diff adds, with whitespace collapsed. Lines shorter than
 * minLength (such as a lone `}`) are ignored: they say nothing about the bug.
 */
export function addedLines(diff: string, minLength = 10): string[] {
  return diff
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1).replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= minLength);
}

/**
 * The id of an already-proved mutant that this diff repeats, or null.
 * A repeat is a change to the same file that adds one of the same lines
 * (GitHub issue #22: ids differ when the diffs are not byte-identical).
 */
export function findDuplicate(diff: string, proved: { id: string; diff: string }[]): string | null {
  const files = parseUnifiedDiff(diff).files;
  if (files.length !== 1) return null;
  const lines = new Set(addedLines(diff));
  if (lines.size === 0) return null;
  for (const p of proved) {
    const pFiles = parseUnifiedDiff(p.diff).files;
    if (pFiles.length !== 1 || pFiles[0] !== files[0]) continue;
    if (addedLines(p.diff).some((l) => lines.has(l))) return p.id;
  }
  return null;
}

export function checkHunterTest(code: string, srcDir: string): { ok: boolean; reason?: string } {
  if (!code.includes('import')) return { ok: false, reason: 'Missing imports' };
  if (!code.includes('from "vitest"') && !code.includes("from 'vitest'")) return { ok: false, reason: 'Must import from "vitest"' };
  if (!code.includes('expect(')) return { ok: false, reason: 'Missing expect' };
  if (code.includes('.skip') || code.includes('.only') || code.includes('.todo')) return { ok: false, reason: 'Test modifier used' };
  if (code.includes('process.exit')) return { ok: false, reason: 'process.exit used' };
  // Block actual network calls and network module imports, but allow URL string literals
  const networkCallPatterns = [
    /\bfetch\s*\(/,           // fetch(
    /\bXMLHttpRequest\b/,      // XMLHttpRequest
    /\bWebSocket\b/,           // WebSocket
  ];
  const networkImportPatterns = [
    /from\s+["']node:http["']/,    // import from "node:http"
    /from\s+["']node:https["']/,   // import from "node:https"
    /from\s+["']http["']/,         // import from "http"
    /from\s+["']https["']/,        // import from "https"
    /from\s+["']node:net["']/,     // import from "node:net"
    /from\s+["']axios["']/,        // import from "axios"
    /from\s+["']undici["']/,       // import from "undici"
    /from\s+["']node-fetch["']/,   // import from "node-fetch"
    /require\(["']node:http["']\)/,     // require("node:http")
    /require\(["']node:https["']\)/,   // require("node:https")
    /require\(["']http["']\)/,         // require("http")
    /require\(["']https["']\)/,        // require("https")
    /require\(["']node:net["']\)/,     // require("node:net")
    /require\(["']axios["']\)/,        // require("axios")
    /require\(["']undici["']\)/,       // require("undici")
    /require\(["']node-fetch["']\)/,   // require("node-fetch")
  ];
  
  for (const pattern of networkCallPatterns) {
    if (pattern.test(code)) return { ok: false, reason: 'Network call used' };
  }
  for (const pattern of networkImportPatterns) {
    if (pattern.test(code)) return { ok: false, reason: 'Network module imported' };
  }
  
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
