import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedLines, findDuplicate } from '../src/guards.js';
import { loadProvedDiffs } from '../src/proved.js';

const header = (file: string) => `diff --git a/${file} b/${file}
index 0708453..a37f3d7 100644
--- a/${file}
+++ b/${file}
`;

// Night 3 (ufo#11) and night 4 (ufo#14): same bug, different diffs.
const night3Host = header('src/encoding.ts') + `@@ -172,5 +172,6 @@
 export function encodeHost(name = "") {
+  return toASCII(name.toLowerCase());
   return toASCII(name);
 }
`;
const night4Host = header('src/encoding.ts') + `@@ -172,5 +172,5 @@
 export function encodeHost(name = "") {
-  return toASCII(name);
+  return toASCII(name.toLowerCase());
 }
`;
// ufo#13 changed two places; ufo#16 only the second.
const twoChanges = header('src/parse.ts') + `@@ -53,7 +53,7 @@
-    const [, _proto, _pathname = ""] = _specialProtoMatch;
+    const [, _proto = "", _pathname] = _specialProtoMatch;
@@ -134,7 +134,7 @@
-    password: decode(password),
+    password: decode(password || "password"),
`;
const oneChange = header('src/parse.ts') + `@@ -134,7 +134,7 @@
-    password: decode(password),
+    password: decode(password || "password"),
`;

describe('addedLines', () => {
  it('returns added lines with whitespace collapsed and short lines dropped', () => {
    const diff = header('src/a.ts') + '@@ -1,2 +1,3 @@\n-  old line here\n+  const   x =  compute(y);\n+  }\n';
    expect(addedLines(diff)).toEqual(['const x = compute(y);']);
  });
});

describe('findDuplicate', () => {
  it('matches the same bug across nights even when the diffs differ', () => {
    expect(findDuplicate(night4Host, [{ id: '672aea168b', diff: night3Host }])).toBe('672aea168b');
  });

  it('matches a mutant that repeats one of the changes of a proved one', () => {
    expect(findDuplicate(oneChange, [{ id: '4005f508bc', diff: twoChanges }])).toBe('4005f508bc');
  });

  it('ignores proved mutants in other files or with different changes', () => {
    const otherFile = oneChange.replaceAll('src/parse.ts', 'src/url.ts');
    expect(findDuplicate(oneChange, [{ id: 'a', diff: otherFile }, { id: 'b', diff: night3Host }])).toBeNull();
    expect(findDuplicate(oneChange, [])).toBeNull();
  });
});

describe('loadProvedDiffs', () => {
  it('reads proved diffs from every run and skips other files', async () => {
    const runs = mkdtempSync(join(tmpdir(), 'sab-runs-'));
    try {
      mkdirSync(join(runs, 'run-1/proved'), { recursive: true });
      mkdirSync(join(runs, 'run-2/proved'), { recursive: true });
      mkdirSync(join(runs, 'run-3'), { recursive: true });
      writeFileSync(join(runs, 'run-1/proved/aaa.diff'), night3Host);
      writeFileSync(join(runs, 'run-1/proved/aaa.test.ts'), 'test');
      writeFileSync(join(runs, 'run-2/proved/bbb.diff'), oneChange);
      writeFileSync(join(runs, 'latest-report.md'), 'report');
      expect(await loadProvedDiffs(runs)).toEqual([
        { id: 'aaa', diff: night3Host },
        { id: 'bbb', diff: oneChange },
      ]);
    } finally {
      rmSync(runs, { recursive: true, force: true });
    }
  });

  it('returns nothing when the runs folder does not exist', async () => {
    expect(await loadProvedDiffs(join(tmpdir(), 'sab-no-such-dir-' + Date.now()))).toEqual([]);
  });
});
