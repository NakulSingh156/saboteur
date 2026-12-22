import { Git } from "../git.js";
import { Sonar } from "../sonar.js";
import { Config } from "../config.js";
import { Memory, survivalRate } from "../memory.js";
import { parseUnifiedDiff } from "../guards.js";

export interface Target { file: string; kind: "synthetic"|"resurrection"; reason: string; commit?: { sha: string; subject: string }; score: number }

export function scoreFiles(input: { files: string[]; lines: Record<string, number>; issues: Record<string, number>; memory: Memory }): { file: string; score: number; reason: string }[] {
  return input.files.map(file => {
    const lines = input.lines[file] || 0;
    const issues = input.issues[file] || 0;
    const stats = input.memory.files[file] || { planted: 0, killed: 0, survived: 0, proved: 0, parked: 0 };
    const survival = survivalRate(stats);
    const neverPlanted = stats.planted === 0 ? 1 : 0;
    const score = Math.log2(1 + lines) + 2 * issues + 3 * survival + neverPlanted;
    return { file, score, reason: `lines:${lines},issues:${issues},survival:${survival.toFixed(2)},new:${neverPlanted}` };
  });
}

export async function scout(deps: { 
  git: Git; 
  sonar: Sonar; 
  cfg: Config; 
  memory: Memory; 
  listSrcFiles: () => Promise<{ file: string; lines: number }[]>; 
  rng: () => number; 
  cycle: number; 
  usedCommits: Set<string> 
}): Promise<Target> {
  const allFiles = await deps.listSrcFiles();
  const filePaths = allFiles.map(f => f.file);
  const lineCounts = Object.fromEntries(allFiles.map(f => [f.file, f.lines]));

  if (deps.cycle % 3 === 0) {
    const fixes = await deps.git.fixCommits(deps.cfg.targetSrcGlob, 100);
    for (const fix of fixes) {
      if (deps.usedCommits.has(fix.sha)) continue;
      if (deps.memory.usedCommits?.includes(fix.sha)) continue;
      if (deps.memory.deadCommits?.includes(fix.sha)) continue;
      const patch = await deps.git.showPatch(fix.sha, deps.cfg.targetSrcGlob);
      const { files } = parseUnifiedDiff(patch);
      if (files.length === 1 && filePaths.includes(files[0])) {
        const canApply = typeof deps.git.canApplyPatch === 'function'
          ? await deps.git.canApplyPatch(deps.cfg.targetRepo, patch, true)
          : true;
        if (!canApply) {
          if (!deps.memory.deadCommits) deps.memory.deadCommits = [];
          deps.memory.deadCommits.push(fix.sha);
          continue;
        }
        deps.usedCommits.add(fix.sha);
        const issues = await deps.sonar.issuesByFile(deps.cfg.sonarProject || '');
        const fileIssues = issues[files[0]]?.length || 0;
        return { 
          file: files[0], 
          kind: "resurrection", 
          reason: `resurrection: ${fix.subject}`, 
          commit: fix, 
          score: fileIssues // simplified
        };
      }
    }
  }

  const issues = deps.cfg.sonarProject ? await deps.sonar.issuesByFile(deps.cfg.sonarProject) : {};
  const issueCounts = Object.fromEntries(
    filePaths.map(f => [f, issues[f]?.length || 0])
  );
  
  const scored = scoreFiles({ files: filePaths, lines: lineCounts, issues: issueCounts, memory: deps.memory });
  const totalScore = scored.reduce((sum, s) => sum + s.score, 0);
  let r = deps.rng() * totalScore;
  for (const s of scored) {
    r -= s.score;
    if (r <= 0) return { file: s.file, kind: "synthetic", reason: s.reason, score: s.score };
  }
  return { file: scored[0].file, kind: "synthetic", reason: "fallback", score: scored[0].score };
}
