import { describe, it, expect } from 'vitest';
import { RunLog } from '../src/runlog.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';

describe('RunLog', () => {
  it('should redact secrets', async () => {
    const tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'saboteur-test-'));
    const log = new RunLog(tmpDir, 'test-run');
    await log.append(1, 'run_started', { API_KEY: 'secret-123' });
    const events = await log.readAll();
    expect(events[0].data.API_KEY).toBe('***REDACTED***');
  });

  it('should tolerate a torn last line', async () => {
    const tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'saboteur-test-torn-'));
    const logFile = join(tmpDir, 'test-run', 'events.jsonl');
    await fs.mkdir(join(tmpDir, 'test-run'), { recursive: true });
    await fs.writeFile(logFile, '{"ts":"2025-01-01T00:00:00.000Z","runId":"test-run","cycle":1,"type":"run_started","data":{}}\n{"incomplete"');
    
    const log = new RunLog(tmpDir, 'test-run');
    const events = await log.readAll();
    expect(events.length).toBe(1);
  });
});
