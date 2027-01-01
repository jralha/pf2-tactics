// The service worker. It keeps the game's files, so an installed game starts without the internet.
// `tools/offline.ts` fills in the two lists when the game is built.

/** Every file of this version, with a fingerprint of its content. */
const FILES = __FILES__;
/** The files the game needs to start. The others are kept when they are first used. */
const SHELL = __SHELL__;
const CACHE = 'pf2-tactics';

const { scope } = self.registration;
const keyOf = path => new URL(`${path}?v=${FILES[path]}`, scope).href;

async function fingerprint(data) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...bytes.slice(0, 8)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Download a file and keep it, if it is the one that belongs to this version. */
async function download(path) {
  const response = await fetch(new URL(path, scope), { cache: 'no-cache' });
  if (!response.ok) return { response, kept: false };
  const kept = (await fingerprint(await response.clone().arrayBuffer())) === FILES[path];
  // A full disk must not stop the game.
  if (kept) await (await caches.open(CACHE)).put(keyOf(path), response.clone()).catch(() => {});
  return { response, kept };
}

const find = async path => (await caches.open(CACHE)).match(keyOf(path));

/** Keep every file in a list. Returns how many could not be kept. */
async function keep(paths, report = () => {}) {
  const left = [...paths];
  let done = 0, failed = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let path = left.shift(); path !== undefined; path = left.shift()) {
      const kept = (await find(path)) || (await download(path).then(result => result.kept, () => false));
      if (!kept) failed++;
      report(++done, paths.length);
    }
  }));
  return failed;
}

/** Sound players ask for a part of a file, and Safari insists on getting just that part. */
async function part(response, range) {
  const wanted = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (!wanted || response.status !== 200) return response;
  const data = await response.arrayBuffer(), from = Number(wanted[1]), to = Math.min(data.byteLength - 1, wanted[2] ? Number(wanted[2]) : Infinity);
  if (from > to) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${data.byteLength}` } });
  const headers = { 'Content-Type': response.headers.get('Content-Type') ?? '', 'Content-Range': `bytes ${from}-${to}/${data.byteLength}`, 'Content-Length': String(to - from + 1), 'Accept-Ranges': 'bytes' };
  return new Response(data.slice(from, to + 1), { status: 206, headers });
}

async function answer(path, range) {
  const response = (await find(path)) ?? (await download(path)).response;
  return range ? part(response, range) : response;
}

/** Whether the website has a version with other files than this one. */
async function newer() {
  const response = await fetch(new URL('sw.js', scope), { cache: 'no-cache' });
  return response.ok && !(await response.text()).includes(JSON.stringify(FILES));
}

self.addEventListener('install', event => event.waitUntil(keep(SHELL).then(failed => {
  // During an update the website may still hand out older files. The browser tries again later.
  if (failed > 0) throw new Error(`${failed} files did not match this version`);
})));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE), current = new Set(Object.keys(FILES).map(keyOf));
  await Promise.all((await cache.keys()).filter(request => !current.has(request.url)).map(request => cache.delete(request)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const path = decodeURIComponent(request.url.slice(scope.length).split(/[?#]/)[0]) || 'index.html';
  if (path in FILES) event.respondWith(answer(path, request.headers.get('Range')));
});

self.addEventListener('message', event => {
  if (event.data === 'update') self.skipWaiting();
  if (event.data === 'check') event.waitUntil(newer().then(found => event.ports[0].postMessage(found), () => event.ports[0].postMessage(false)));
  if (event.data === 'keep') {
    const [port] = event.ports;
    event.waitUntil(keep(Object.keys(FILES), (done, total) => port?.postMessage({ done, total })).then(failed => port?.postMessage({ failed })));
  }
});
