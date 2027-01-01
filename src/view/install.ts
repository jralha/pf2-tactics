import { h } from './dom';

/** Sent by Chrome, Edge and other Chromium browsers when the game can be installed. */
interface InstallPrompt extends Event { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome: string }> }

let waiting: InstallPrompt | null = null;
/** Whether every file is kept for playing offline, or how far that is. */
let kept = '';
let keeping = false;

/** Whether the game runs in its own window instead of a browser tab. */
const installed = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Redraw every install button and offline note on the page. */
function show(): void {
  for (const button of document.querySelectorAll<HTMLElement>('.install')) button.hidden = !waiting;
  for (const note of document.querySelectorAll('.offline-note')) note.textContent = kept;
}

async function install(): Promise<void> {
  const prompt = waiting;
  if (!prompt) return;
  waiting = null;
  show();
  await prompt.prompt();
}

/** A button that installs the game. It stays hidden where the browser can't do that from a button. */
export const installButton = () => h('button', { className: 'install', hidden: !waiting, onClick: () => void install() }, 'Install');

/** The rows about installing and playing offline, for the options. */
export function installRows(): HTMLElement[] {
  const how = installed() ? 'Installed' : waiting ? '' : isApple() ? 'In Safari, tap Share, then Add to Home Screen' : 'Use Install or Add to Home screen in your browser\'s menu';
  return [
    h('div', { className: 'option wide' }, h('span', {}, 'Install the game'), h('span', {}, how, installButton())),
    h('div', { className: 'option wide' }, h('span', {}, 'Play offline'), h('span', {}, 'serviceWorker' in navigator && navigator.serviceWorker.controller
      ? [h('span', { className: 'offline-note', ariaLive: 'polite' }, kept), h('button', { className: 'plain-button', onClick: () => keepAll() }, 'Download everything')] : 'Not ready yet. Reload the page once, or use another browser.')),
  ];
}

/** Keep every file of the game, about 23 MB, so it can be played offline. */
function keepAll(): void {
  const worker = navigator.serviceWorker.controller;
  if (!worker || keeping) return;
  keeping = true;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }: MessageEvent<{ done: number; total: number } | { failed: number }>) => {
    if ('failed' in data) { keeping = false; port1.close(); }
    kept = 'failed' in data ? (data.failed > 0 ? 'Some files are missing. Try again.' : 'Ready') : `${Math.floor((data.done / data.total) * 100)}%`;
    show();
  };
  worker.postMessage('keep', [port2]);
}

/** Whether a new version is loading. Browsers put that off while a page keeps drawing, so the game stops for a moment. */
let updating = false;
export const isUpdating = () => updating;

/** A line at the top of the page about a new version. */
function announce(text: string, ...buttons: HTMLElement[]): void {
  const notice = document.querySelector<HTMLElement>('#update')!;
  notice.replaceChildren(h('span', {}, text), ...buttons);
  notice.hidden = !text;
}

/** Make the game installable and playable offline. Only a finished build has a service worker. */
export async function setUpInstall(): Promise<void> {
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); waiting = event as InstallPrompt; show(); });
  window.addEventListener('appinstalled', () => { waiting = null; show(); keepAll(); });
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const workers = navigator.serviceWorker;
  // A page without a service worker gets one on its first visit. Only a change of version needs a reload.
  let controlled = !!workers.controller, touched = false, asked = false;
  workers.addEventListener('controllerchange', () => {
    if (controlled) location.reload();
    controlled = true;
    if (installed()) keepAll();
  });
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => { touched = true; if (!asked) updating = false; }, { once: true, capture: true });

  const watch = (registration: ServiceWorkerRegistration) => {
    /** Start the version that is ready, unless the player is in the middle of something and has not agreed. */
    const start = (worker: ServiceWorker) => {
      if (asked || !touched) { worker.postMessage('update'); return; }
      updating = false;
      ask();
    };
    const load = () => {
      updating = true;
      if (asked) announce('Loading the new version.');
      if (registration.waiting) { start(registration.waiting); return; }
      void registration.update().catch(() => {});
      // Without an answer the game goes on, and tries again at the next visit.
      setTimeout(() => { if (updating) { updating = asked = false; announce(''); } }, 30_000);
    };
    const ask = () => announce('A new version is ready. Loading it starts a new battle.',
      h('button', { className: 'primary', onClick: () => { asked = true; load(); } }, 'Load it'), h('button', { onClick: () => announce('') }, 'Later'));
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing!;
      worker.addEventListener('statechange', () => { 
        if (worker.state === 'installed' && controlled) start(worker);
        // Right after a release the website may still hand out older files.
        if (worker.state === 'redundant' && updating) { updating = asked = false; announce(''); }
      });
    });
    const check = () => {
      if (document.hidden || updating || !workers.controller) return;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data: found }: MessageEvent<boolean>) => {
        port1.close();
        // Before the player has done anything, a new version can start without asking.
        if (found) { if (touched) ask(); else load(); }
      };
      workers.controller.postMessage('check', [port2]);
    };
    if (registration.waiting && controlled) start(registration.waiting); else check();
    // A game left open for days still hears about new versions.
    document.addEventListener('visibilitychange', check);
  };
  try {
    const known = await workers.getRegistration();
    watch(known?.active ? known : await workers.register('sw.js', { updateViaCache: 'none' }));
  } catch { /* Private windows may refuse service workers. The game works without one. */ }
  if (installed() && workers.controller) keepAll();
}
