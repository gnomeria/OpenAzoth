/**
 * Local helper: serves the built page on 127.0.0.1 and lets it save macros to keyd.
 * It runs as the normal user; only server/apply-keyd-config runs as root.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateConfig, MacroError, parseMacros, type Macro } from '../src/devices/keyd/config.ts';

const APPLY = '/usr/local/libexec/better-azoth-apply';
const MAX_BODY = 64 * 1024;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.gif': 'image/gif', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

export interface ApplyResult {
  code: number | null;
  message: string;
}
export interface HelperOptions {
  dist: string;
  store: string;
  ready: () => boolean;
  apply: (config: string) => Promise<ApplyResult>;
}

function applyWithSudo(config: string): Promise<ApplyResult> {
  return new Promise((done) => {
    const p = spawn('/usr/bin/sudo', ['-n', APPLY], { stdio: ['pipe', 'ignore', 'pipe'] });
    let message = '';
    p.stderr.on('data', (d) => (message += d));
    p.stdin.on('error', () => undefined); // the exit code tells the story
    p.on('error', (e) => done({ code: null, message: e.message }));
    p.on('close', (code) => done({ code, message: message.trim() }));
    p.stdin.end(config);
  });
}

async function readStore(path: string): Promise<Macro[]> {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  return parseMacros(JSON.parse(text).macros);
}

async function writeStore(path: string, macros: Macro[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify({ version: 1, macros }, null, 2) + '\n');
  await rename(`${path}.tmp`, path);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_BODY) throw new MacroError('Request too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createHelper(opts: HelperOptions) {
  const root = resolve(opts.dist);
  let saving: Promise<unknown> = Promise.resolve();

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  async function save(macros: Macro[]): Promise<[number, unknown]> {
    if (!opts.ready()) return [409, { error: 'Setup is missing. Run: sudo ./server/install.sh' }];
    const r = await opts.apply(generateConfig(macros));
    // 3 = installed, but keyd isn't running
    if (r.code !== 0 && r.code !== 3) return [500, { error: r.message || `apply failed (${r.code})` }];
    await writeStore(opts.store, macros);
    return [200, { macros, warning: r.code === 3 ? r.message : null }];
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Other websites must not reach this: a fixed Host stops DNS rebinding, Origin stops cross-site writes.
    const host = req.headers.host ?? '';
    const port = req.socket.localPort;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return json(res, 403, { error: 'Bad host' });
    const path = new URL(req.url ?? '/', `http://${host}`).pathname;

    if (path === '/api/macros') {
      if (req.method === 'GET') return json(res, 200, { ready: opts.ready(), macros: await readStore(opts.store) });
      if (req.method !== 'PUT') return json(res, 405, { error: 'Method not allowed' });
      if (req.headers.origin !== `http://${host}`) return json(res, 403, { error: 'Bad origin' });
      let macros: Macro[];
      try {
        macros = parseMacros(JSON.parse(await readBody(req)));
      } catch (e) {
        if (e instanceof MacroError || e instanceof SyntaxError) return json(res, 400, { error: e.message });
        throw e;
      }
      const job = saving.then(() => save(macros));
      saving = job.catch(() => undefined);
      return json(res, ...(await job));
    }

    if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
    let name;
    try {
      name = decodeURIComponent(path === '/' ? '/index.html' : path);
    } catch {
      return json(res, 400, { error: 'Bad path' });
    }
    const file = resolve(join(root, name));
    if (!file.startsWith(root + sep)) return json(res, 404, { error: 'Not found' });
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'x-frame-options': 'DENY', 'cache-control': 'no-cache' });
      res.end(data);
    } catch {
      json(res, 404, { error: 'Not found' });
    }
  }

  return createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) json(res, 500, { error: e instanceof Error ? e.message : String(e) });
      else res.destroy();
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 5190);
  const here = dirname(fileURLToPath(import.meta.url));
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  createHelper({
    dist: join(here, '../dist'),
    store: join(config, 'better-azoth/macros.json'),
    ready: () => existsSync(APPLY),
    apply: applyWithSudo,
  }).listen(port, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${port}/ in Chrome, Edge or Helium`));
}
