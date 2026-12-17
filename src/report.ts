import { RunEvent } from './runlog.js';
import { Memory } from './memory.js';
import fs from 'fs';
import path from 'path';

export function morningReport(events: RunEvent[], memory: Memory): string {
  const killed = events.filter(e => (e as any).kind === 'mutant_killed').length;
  const survived = events.filter(e => (e as any).kind === 'mutant_survived').length;
  const strength = killed + survived > 0 ? (killed / (killed + survived) * 100).toFixed(1) : '0.0';
  
  let markdown = `# N silent ways your code could break were found tonight\n\n`;
  markdown += `### Proved Blind Spots\n\n| File | Bug Sentence | Test Path | PR Link |\n|---|---|---|---|\n`;
  
  const proved = events.filter(e => (e as any).kind === 'test_proved');
  for (const p of proved) {
    const pAny = p as any;
    const pr = events.find(e => (e as any).kind === 'pr_opened' && (e as any).mutantId === pAny.mutantId);
    markdown += `| ${pAny.file} | ${pAny.description} | ${pAny.testPath} | ${(pr as any)?.url || '-'} |\n`;
  }
  
  markdown += `\nTest-suite strength: ${strength}%\n`;
  markdown += `Killed: ${killed}, Survived: ${survived}\n`;
  
  return markdown;
}

export function writeReports(runDir: string, runsDir: string, markdown: string) {
  const morningReportPath = path.join(runDir, 'morning-report.md');
  const latestReportPath = path.join(runsDir, 'latest-report.md');
  
  fs.writeFileSync(morningReportPath, markdown);
  fs.writeFileSync(latestReportPath, markdown);
}
