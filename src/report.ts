import { RunEvent, EventType } from './runlog.js';
import { Memory, FileStats, survivalRate } from './memory.js';
import fs from 'fs';
import path from 'path';
import { promises as fsp } from 'fs';

function getData<T>(event: RunEvent, key: string): T | undefined {
  return event.data[key] as T | undefined;
}

export function morningReport(events: RunEvent[], memory: Memory): string {
  const runStarted = events.find(e => e.type === 'run_started');
  const lastEvent = events[events.length - 1];
  const durationMs = runStarted && lastEvent
    ? new Date(lastEvent.ts).getTime() - new Date(runStarted.ts).getTime()
    : 0;
  const durationSec = (durationMs / 1000).toFixed(1);

  const provedEvents = events.filter(e => e.type === 'test_proved');
  const killed = events.filter(e => e.type === 'mutant_killed').length;
  const survived = events.filter(e => e.type === 'mutant_survived').length;
  const parked = events.filter(e => e.type === 'mutant_parked').length;
  const strength = killed + survived > 0 ? (killed / (killed + survived) * 100).toFixed(1) : '0.0';

  let markdown = `# ${provedEvents.length} silent ways your code could break were found tonight\n\n`;
  markdown += `### Proved Blind Spots\n\n| File | Bug Sentence | Test Path | PR Link |\n|---|---|---|---|\n`;

  for (const p of provedEvents) {
    const file = getData<string>(p, 'file') ?? '';
    const description = getData<string>(p, 'description') ?? '';
    const testPath = getData<string>(p, 'testPath') ?? '';
    const mutantId = getData<number>(p, 'mutantId');
    const pr = mutantId !== undefined
      ? events.find(e => e.type === 'pr_opened' && getData<number>(e, 'mutantId') === mutantId)
      : undefined;
    const prUrl = pr ? getData<string>(pr, 'url') : undefined;
    markdown += `| ${file} | ${description} | ${testPath} | ${prUrl ?? '-'} |\n`;
  }

  markdown += `\nTest-suite strength: ${strength}%\n`;
  markdown += `Killed: ${killed}, Survived: ${survived}, Parked: ${parked}\n`;

  // Top-5 per-file survival from memory
  const fileStats = Object.entries(memory.files)
    .map(([file, stats]) => ({ file, rate: survivalRate(stats), stats }))
    .filter(({ rate }) => rate > 0)
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 5);

  if (fileStats.length > 0) {
    markdown += `\n### Top Survival Rates\n\n| File | Survival Rate | Planted | Survived |\n|---|---|---|---|\n`;
    for (const { file, rate, stats } of fileStats) {
      markdown += `| ${file} | ${(rate * 100).toFixed(1)}% | ${stats.planted} | ${stats.survived} |\n`;
    }
  }

  // Total spend
  const spendEvent = events.find(e => e.type === 'gate_status' || e.type === 'budget_stop' || e.type === 'time_stop');
  const totalSpend = spendEvent ? getData<number>(spendEvent, 'spentUsd') : 0;
  if (totalSpend !== undefined && totalSpend > 0) {
    markdown += `\nTotal spend: $${totalSpend.toFixed(4)}\n`;
  }

  markdown += `\nDuration: ${durationSec}s\n`;

  return markdown;
}

export async function writeReports(runDir: string, runsDir: string, markdown: string): Promise<void> {
  const morningReportPath = path.join(runDir, 'morning-report.md');
  const latestReportPath = path.join(runsDir, 'latest-report.md');

  await fsp.mkdir(path.dirname(morningReportPath), { recursive: true });
  await fsp.mkdir(path.dirname(latestReportPath), { recursive: true });

  const tmpMorning = `${morningReportPath}.tmp`;
  const tmpLatest = `${latestReportPath}.tmp`;

  await fsp.writeFile(tmpMorning, markdown);
  await fsp.rename(tmpMorning, morningReportPath);

  await fsp.writeFile(tmpLatest, markdown);
  await fsp.rename(tmpLatest, latestReportPath);
}