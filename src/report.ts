import { RunEvent } from './runlog.js';
import { Memory, survivalRate } from './memory.js';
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
  
  // Keyed by cycle and mutant: the same bug can be planted again later in the night.
  const provedPairs = new Set<string>();
  for (const e of events) {
    if (e.type === 'test_proved') {
      const mid = getData<string>(e, 'mutantId');
      if (mid !== undefined) {
        provedPairs.add(`${e.cycle}:${mid}`);
      }
    }
  }

  const parkedEvents = events.filter(e => e.type === 'mutant_parked' || e.type === 'test_failed_proof');
  const seenParkedKeys = new Set<string>();
  let parked = 0;
  for (const pe of parkedEvents) {
    const mid = getData<string>(pe, 'mutantId');
    if (mid !== undefined) {
      const key = `${pe.cycle}:${mid}`;
      if (!provedPairs.has(key) && !seenParkedKeys.has(key)) {
        seenParkedKeys.add(key);
        parked++;
      }
    } else {
      if (pe.type === 'mutant_parked') {
        parked++;
      }
    }
  }

  const strength = killed + survived > 0 ? (killed / (killed + survived) * 100).toFixed(1) : '0.0';

  const provedCount = provedEvents.length;
  let headerText = '';
  if (provedCount === 1) {
    headerText = `# 1 silent way your code could break was found tonight`;
  } else {
    headerText = `# ${provedCount} silent ways your code could break were found tonight`;
  }

  let markdown = `${headerText}\n\n`;
  markdown += `### Proved Blind Spots\n\n| File | Bug Sentence | Test Path | PR Link |\n|---|---|---|---|\n`;

  const escapeCell = (val: string | undefined) => {
    if (!val) return '';
    return val.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  };

  for (const p of provedEvents) {
    const file = escapeCell(getData<string>(p, 'file'));
    const description = escapeCell(getData<string>(p, 'description'));
    const testPath = escapeCell(getData<string>(p, 'testPath'));
    const mutantId = getData<string>(p, 'mutantId');
    const pr = mutantId !== undefined
      ? events.find(e => e.type === 'pr_opened' && getData<string>(e, 'mutantId') === mutantId)
      : undefined;
    const prUrl = escapeCell(pr ? getData<string>(pr, 'url') : undefined);
    markdown += `| ${file} | ${description} | ${testPath} | ${prUrl || '-'} |\n`;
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
      const escapedFile = escapeCell(file);
      markdown += `| ${escapedFile} | ${(rate * 100).toFixed(1)}% | ${stats.planted} | ${stats.survived} |\n`;
    }
  }

  // Total spend
  // Reads the LAST event of any type whose data.spentUsd is a number. Still leave the line out when it is 0/undefined.
  let totalSpend: number | undefined = undefined;
  for (const e of events) {
    const spent = getData<number>(e, 'spentUsd');
    if (typeof spent === 'number') {
      totalSpend = spent;
    }
  }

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