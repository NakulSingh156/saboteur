import { Checkpoint } from './checkpoint.js';

export function statusText(checkpoint: Checkpoint | undefined): string {
  if (!checkpoint) {
    return 'no run yet';
  }

  const parts: string[] = [];

  // 1. The night (runId or night date)
  parts.push(`Night: ${checkpoint.runId}`);

  // 2. The bug number and step (phase, cycle, and current mutant if any)
  let stepDesc = `Cycle ${checkpoint.cycle}, Phase ${checkpoint.phase}`;
  if (checkpoint.current?.mutantId) {
    stepDesc += ` (Mutant: ${checkpoint.current.mutantId})`;
  }
  parts.push(`Step: ${stepDesc}`);

  // 3. The file (current file if any)
  if (checkpoint.current?.file) {
    parts.push(`File: ${checkpoint.current.file}`);
  }

  // 4. What the bug is (description / diff / kind)
  if (checkpoint.current) {
    if (checkpoint.current.mutantId === '') {
      parts.push('Bug: not planted yet');
    } else if (checkpoint.current.description) {
      parts.push(`Bug: ${checkpoint.current.description}`);
    } else if (checkpoint.current.kind) {
      parts.push(`Bug kind: ${checkpoint.current.kind}`);
    }
  }

  // 5. The totals (stats)
  const stats = checkpoint.stats;
  parts.push(`Totals: planted ${stats.planted}, killed ${stats.killed}, survived ${stats.survived}, proved ${stats.proved}, parked ${stats.parked}, prs ${stats.prs}`);

  return parts.join('\n');
}
