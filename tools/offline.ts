import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Files a player never needs while playing. */
const SKIP = /^(sw\.js|preview\.jpg)$/;
/** The files the game needs to start. */
const SHELL = /^(index\.html|manifest\.webmanifest|icons\/|assets\/[^/]+\.(js|css|woff2)$|assets\/fonts\/)/;

/** Every file under a folder, by its path in there, with a fingerprint of its content. */
export function fingerprints(folder: string): Record<string, string> {
  return Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name)).map(file => [file.slice(folder.length + 1).replaceAll('\\', '/'), file])
    .filter(([path]) => !SKIP.test(path)).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, file]) => [path, createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16)]));
}

/** The service worker for a list of files. */
export function writeWorker(source: string, files: Record<string, string>): string {
  const shell = Object.keys(files).filter(path => SHELL.test(path));
  return source.replace('__FILES__', () => JSON.stringify(files)).replace('__SHELL__', () => JSON.stringify(shell));
}

/** Adds the service worker to a finished build, listing every file in it. */
export function offline(): Plugin {
  let folder = '';
  return {
    name: 'offline', apply: 'build',
    configResolved(config) { folder = resolve(config.root, config.build.outDir); },
    closeBundle() { writeFileSync(join(folder, 'sw.js'), writeWorker(readFileSync(new URL('../src/offline/worker.js', import.meta.url), 'utf8'), fingerprints(folder))); },
  };
}
