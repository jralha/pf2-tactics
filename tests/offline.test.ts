import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, test } from 'vitest';
import { fingerprints, writeWorker } from '../tools/offline';

const SCOPE = 'https://example.test/game/';
const source = readFileSync(new URL('../src/offline/worker.js', import.meta.url), 'utf8');
const print = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** The website, what the browser keeps, and the addresses asked for. */
let site: Record<string, string>, stored: Map<string, Response>, asked: string[], online: boolean;
beforeEach(() => { site = { 'index.html': '<p>one</p>', 'assets/a.js': 'start()', 'assets/audio/m.ogg': '0123456789' }; stored = new Map(); asked = []; online = true; });

const cache = {
  match: async (key: string) => stored.get(key)?.clone(),
  put: async (key: string, response: Response) => { stored.set(key, response); },
  keys: async () => [...stored.keys()].map(url => ({ url })),
  delete: async ({ url }: { url: string }) => stored.delete(url),
};

/** Run the worker for the files the website has now. */
function start(files = Object.fromEntries(Object.entries(site).map(([path, text]) => [path, print(text)]))) {
  const listeners: Record<string, (event: object) => void> = {};
  const self = { registration: { scope: SCOPE }, clients: { claim: async () => {} }, skipWaiting: () => {}, addEventListener: (type: string, run: (event: object) => void) => { listeners[type] = run; } };
  const fetch = async (url: URL) => {
    const path = url.href.slice(SCOPE.length);
    asked.push(path);
    if (!online) throw new TypeError('offline');
    return path in site ? new Response(site[path]) : new Response('', { status: 404 });
  };
  new Function('self', 'caches', 'fetch', writeWorker(source, files))(self, { open: async () => cache }, fetch);
  const wait = (type: string) => { let result: Promise<unknown> = Promise.resolve(); listeners[type]({ waitUntil: (work: Promise<unknown>) => { result = work; } }); return result; };
  const get = (path: string, headers: Record<string, string> = {}) => {
    let answer: Promise<Response> | undefined;
    listeners.fetch({ request: new Request(SCOPE + path, { headers }), respondWith: (response: Promise<Response>) => { answer = response; } });
    return answer;
  };
  const check = () => new Promise(resolve => listeners.message({ data: 'check', ports: [{ postMessage: resolve }], waitUntil: () => {} }));
  return { check, install: () => wait('install'), activate: () => wait('activate'), get };
}

test('the game starts offline once installed, with any address options', async () => {
  const worker = start();
  await worker.install();
  expect(asked.sort()).toEqual(['assets/a.js', 'index.html']);
  online = false;
  expect(await (await worker.get('?skip&seed=5'))!.text()).toBe('<p>one</p>');
  expect(await (await worker.get('assets/a.js'))!.text()).toBe('start()');
});

test('other files are kept when they are first used', async () => {
  const worker = start();
  await worker.get('assets/audio/m.ogg');
  online = false;
  const part = (await worker.get('assets/audio/m.ogg', { Range: 'bytes=2-4' }))!;
  expect([part.status, await part.text(), part.headers.get('Content-Range')]).toEqual([206, '234', 'bytes 2-4/10']);
  expect((await worker.get('assets/audio/m.ogg', { Range: 'bytes=5-' }))!.headers.get('Content-Length')).toBe('5');
});

test('a new version replaces only what changed', async () => {
  await start().install();
  site['index.html'] = '<p>two</p>';
  asked = [];
  const worker = start();
  await worker.install();
  expect(asked).toEqual(['index.html']);
  await worker.activate();
  expect(stored.size).toBe(2);
  expect(await (await worker.get(''))!.text()).toBe('<p>two</p>');
});

test('the worker notices when the website has other files', async () => {
  const worker = start();
  site['sw.js'] = writeWorker(source, Object.fromEntries(Object.entries(site).map(([path, text]) => [path, print(text)])));
  expect(await worker.check()).toBe(false);
  site['sw.js'] = writeWorker(source, { 'index.html': print('<p>two</p>') });
  expect(await worker.check()).toBe(true);
  online = false;
  expect(await worker.check()).toBe(false);
});

test('files of another version are never kept', async () => {
  const worker = start({ 'index.html': print('<p>two</p>') });
  await expect(worker.install()).rejects.toThrow('did not match');
  expect(stored.size).toBe(0);
});

test('files outside the list go to the website', () => { expect(start().get('preview.jpg')).toBeUndefined(); });

test('the manifest points at icons that exist', () => {
  const files = fingerprints(new URL('../public', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
  const { icons } = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8')) as { icons: { src: string; sizes: string }[] };
  for (const { src } of icons) expect(Object.keys(files)).toContain(src);
  expect(files['assets/fonts/Seshat.woff2']).toMatch(/^[0-9a-f]{16}$/);
  expect(files['preview.jpg']).toBeUndefined();
});
