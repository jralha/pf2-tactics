// Build the game, serve it on this computer only and open the browser.
import { spawn } from 'node:child_process';
import { build, preview } from 'vite';

// A fixed port, because the browser keeps saved parties per address.
const PORT = 5210;
const url = `http://127.0.0.1:${PORT}/`;
const open = () => { if (!process.argv.includes('--no-open')) spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' }); };

const running = await fetch(url).then(r => r.text()).then(page => page.includes('<title>PF2 Tactics</title>'), () => false);
if (running) {
  console.log(`PF2 Tactics is already running at ${url}`);
  open();
} else {
  await build({ logLevel: 'warn' });
  await preview({ logLevel: 'warn', preview: { host: '127.0.0.1', port: PORT, strictPort: true } });
  console.log(`PF2 Tactics is running at ${url}\nClose this window to stop it.`);
  open();
}
