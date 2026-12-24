import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createHelper, type ApplyResult } from '../server/helper';

let dir: string;
let store: string;
let server: Server;
let port: number;
let ready: boolean;
let result: ApplyResult;
let applied: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'azoth-'));
  store = join(dir, 'config/macros.json');
  writeFileSync(join(dir, 'secret'), 'secret');
  const dist = join(dir, 'dist');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<p>page</p>');
  ready = true;
  result = { code: 0, message: '' };
  applied = [];
  server = createHelper({ dist, store, ready: () => ready, apply: async (c) => (applied.push(c), result) });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterEach(() => {
  server.close();
  rmSync(dir, { recursive: true });
});

/** raw request, because fetch() doesn't allow setting Host or Origin, and normalises paths */
function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; text: string }>((done, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { origin: `http://127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => done({ status: res.statusCode!, text }));
    });
    req.on('error', fail);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const macro = { layer: 'hyper', key: '1', steps: [{ type: 'text', text: 'hi' }] };

it('applies, stores and returns macros', async () => {
  expect((await call('PUT', '/api/macros', [macro])).status).toBe(200);
  expect(applied[0]).toContain('1 = macro(h i)');
  expect(JSON.parse((await call('GET', '/api/macros')).text)).toEqual({ ready: true, macros: [macro] });
});
it('keeps the stored list when keyd rejects the config', async () => {
  await call('PUT', '/api/macros', [macro]);
  const before = readFileSync(store, 'utf8');
  result = { code: 1, message: 'bad line' };
  const r = await call('PUT', '/api/macros', []);
  expect([r.status, JSON.parse(r.text).error]).toEqual([500, 'bad line']);
  expect(readFileSync(store, 'utf8')).toBe(before);
});
it('saves with a warning when keyd is not running', async () => {
  result = { code: 3, message: 'not running' };
  const r = await call('PUT', '/api/macros', [macro]);
  expect([r.status, JSON.parse(r.text).warning]).toEqual([200, 'not running']);
  expect(existsSync(store)).toBe(true);
});
it('refuses other sites, other hosts, bad input and missing setup', async () => {
  expect((await call('PUT', '/api/macros', [macro], { origin: 'https://evil.example' })).status).toBe(403);
  expect((await call('PUT', '/api/macros', [macro], { host: `evil.example:${port}` })).status).toBe(403);
  expect((await call('GET', '/api/macros', undefined, { host: `evil.example:${port}` })).status).toBe(403);
  expect((await call('PUT', '/api/macros', [{ ...macro, key: 'h' }])).status).toBe(400);
  ready = false;
  expect((await call('PUT', '/api/macros', [macro])).status).toBe(409);
  expect(applied).toHaveLength(0);
});
it('serves the page and nothing outside dist', async () => {
  expect((await call('GET', '/')).text).toContain('page');
  for (const p of ['/../secret', '/%2e%2e/secret', '/..%2fsecret', '/%']) expect((await call('GET', p)).text).not.toBe('secret');
});
