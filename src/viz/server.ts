import { promises as fs } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { isValidRunId, type RunEvent } from '../runlog.js';
import type { StepRecord } from '../trace.js';
import { listRuns, loadRun, parseLines, publicEvent, toVizStep } from './history.js';

export type CrewStatus = 'working' | 'finished' | 'crashed' | 'none';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Reads whole new lines from a growing file. */
class Tail {
  private offset = 0;
  private rest = '';

  constructor(private readonly file: string) {}

  async read(): Promise<string> {
    let handle;
    try {
      handle = await fs.open(this.file, 'r');
      const { size } = await handle.stat();
      if (size <= this.offset) return '';
      const buffer = Buffer.alloc(size - this.offset);
      await handle.read(buffer, 0, buffer.length, this.offset);
      this.offset = size;
      const text = this.rest + buffer.toString('utf8');
      const end = text.lastIndexOf('\n') + 1;
      this.rest = text.slice(end);
      return text.slice(0, end);
    } catch {
      return '';
    } finally {
      await handle?.close();
    }
  }
}

/** Follows the newest run and passes on every new step, event and status change. */
export class RunWatcher {
  runId = '';
  status: CrewStatus = 'none';
  private events?: Tail;
  private steps?: Tail;
  private finished = false;
  private pid?: number;

  constructor(
    private readonly runsDir: string,
    private readonly send: (type: string, data: unknown) => void,
    private readonly alive: (pid: number) => boolean = isAlive
  ) {}

  async poll(): Promise<void> {
    const names = await fs.readdir(this.runsDir).catch(() => [] as string[]);
    const newest = names.filter(isValidRunId).sort((a, b) => a.localeCompare(b)).at(-1);
    if (!newest) return;
    if (newest !== this.runId) {
      const first = this.runId === '';
      this.runId = newest;
      this.events = new Tail(join(this.runsDir, newest, 'events.jsonl'));
      this.steps = new Tail(join(this.runsDir, newest, 'steps.jsonl'));
      this.finished = false;
      this.pid = undefined;
      if (first) {
        // The page loads what is already there; only news goes down the stream.
        await this.advance(() => {});
        this.status = this.currentStatus();
        return;
      }
      this.send('run', { runId: newest });
    }
    await this.advance(this.send);
    const status = this.currentStatus();
    if (status !== this.status) {
      this.status = status;
      this.send('status', { status });
    }
  }

  private currentStatus(): CrewStatus {
    if (this.finished || this.pid === undefined) return this.runId ? 'finished' : 'none';
    return this.alive(this.pid) ? 'working' : 'crashed';
  }

  private async advance(send: (type: string, data: unknown) => void): Promise<void> {
    for (const line of parseLines<StepRecord & { open?: boolean; pid?: number }>((await this.steps?.read()) ?? '')) {
      if (line.open) {
        this.pid = line.pid;
        this.finished = false;
      } else {
        send('step', toVizStep(line));
      }
    }
    for (const event of parseLines<RunEvent>((await this.events?.read()) ?? '')) {
      if (event.type === 'run_finished' || event.type === 'run_stopped') this.finished = true;
      if (event.type === 'run_resumed') this.finished = false;
      send('event', publicEvent(event));
    }
  }
}

export interface VizServerOptions { runsDir: string; assetsDir: string; pollMs?: number }

export function createVizServer({ runsDir, assetsDir, pollMs = 250 }: VizServerOptions): Server {
  const clients = new Set<ServerResponse>();
  const send = (type: string, data: unknown) => {
    for (const res of clients) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const watcher = new RunWatcher(runsDir, send);
  let busy: Promise<void> | undefined;
  const tick = () => (busy ??= watcher.poll().finally(() => { busy = undefined; }));
  const timer = setInterval(tick, pollMs);
  timer.unref();
  let beats = 0;
  const heartbeat = setInterval(() => { for (const res of clients) res.write(`: ${++beats}\n\n`); }, 15_000);
  heartbeat.unref();

  const json = (res: ServerResponse, body: unknown, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  async function asset(res: ServerResponse, name: string): Promise<void> {
    const root = resolve(assetsDir);
    const file = resolve(root, name);
    const type = TYPES[extname(file)];
    const body = type && file.startsWith(root + sep) ? await fs.readFile(file).catch(() => undefined) : undefined;
    if (!body) return json(res, { error: 'not found' }, 404);
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
    res.end(body);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (path === '/' || path === '/viz/') {
      res.writeHead(302, { location: '/viz' });
      res.end();
    } else if (path === '/viz') {
      await asset(res, 'index.html');
    } else if (path === '/viz/api/runs') {
      json(res, await listRuns(runsDir));
    } else if (path.startsWith('/viz/api/runs/')) {
      const runId = path.slice('/viz/api/runs/'.length);
      if (!isValidRunId(runId)) return json(res, { error: 'unknown run' }, 404);
      const { summary, steps, events } = await loadRun(runsDir, runId);
      json(res, { summary, steps, events });
    } else if (path === '/viz/api/stream') {
      await tick();
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ runId: watcher.runId, status: watcher.status })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
    } else if (path.startsWith('/viz/')) {
      await asset(res, path.slice('/viz/'.length));
    } else {
      json(res, { error: 'not found' }, 404);
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) res.end();
      else json(res, { error: e instanceof Error ? e.message : String(e) }, 500);
    });
  });
  server.on('close', () => { clearInterval(timer); clearInterval(heartbeat); });
  return server;
}
