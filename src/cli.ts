import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { promises as fs } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';

export interface ParsedCommand {
  cmd: 'night' | 'report' | 'status';
  runId?: string;
}

export function parseCommand(argv: string[]): ParsedCommand {
  if (argv.length === 0) {
    throw new Error('No command provided. Usage: night | report [runId] | status');
  }

  const cmd = argv[0];
  switch (cmd) {
    case 'night':
      if (argv.length > 1) {
        throw new Error('night command does not accept arguments');
      }
      return { cmd: 'night' };
    case 'report':
      if (argv.length > 2) {
        throw new Error('report command accepts at most one argument (runId)');
      }
      return { cmd: 'report', runId: argv[1] };
    case 'status':
      if (argv.length > 1) {
        throw new Error('status command does not accept arguments');
      }
      return { cmd: 'status' };
    default:
      throw new Error(`Unknown command: ${cmd}. Usage: night | report [runId] | status`);
  }
}

export async function listSrcFiles(root: string, srcDir: string): Promise<Map<string, number>> {
  const srcPath = resolve(root, srcDir);
  const result = new Map<string, number>();

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        const content = await fs.readFile(fullPath, 'utf-8');
        const lineCount = content.split('\n').length;
        const relPath = relative(root, fullPath);
        result.set(relPath, lineCount);
      }
    }
  }

  await walk(srcPath);
  return result;
}

export async function main(): Promise<void> {
  try {
    process.loadEnvFile?.();
  } catch {
    // .env file may not exist, that's fine
  }

  const parsed = parseCommand(process.argv.slice(2));
  
  switch (parsed.cmd) {
    case 'night':
      console.log('Running night...');
      // TODO: Implement night command - will call runNight with real deps
      break;
    case 'report':
      console.log(`Generating report${parsed.runId ? ` for ${parsed.runId}` : ''}...`);
      // TODO: Implement report command
      break;
    case 'status':
      console.log('Checking status...');
      // TODO: Implement status command
      break;
  }
}

const currentFileUrl = pathToFileURL(process.argv[1]).href;
if (import.meta.url === currentFileUrl) {
  await main();
}