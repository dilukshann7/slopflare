// Photographs pages of the app against the mock API and reports what looks broken.
// Usage: node test/e2e/shot.mjs <name> [--size 1320x860] [--no-build] [--full] <route> [route ...]
// Every name has its own build and pictures (.work/<name>), so several runs do not disturb each other.
// A route is what follows #/ in the address, for example zones/<id>/dns. {zone} stands for the first domain.
// Leave out the leading slash: Git Bash would turn it into a Windows path.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { open } from './app.mjs';

const root = join(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const sizeAt = args.indexOf('--size');
const [width, height] = (sizeAt < 0 ? '1320x860' : args.splice(sizeAt, 2)[1]).split('x').map(Number);
const skip = flag('--no-build'), full = flag('--full');
const [name, ...routes] = args;
const work = join(root, '.work', name), build = join(work, 'out');
mkdirSync(work, { recursive: true });
if (!skip || !existsSync(build)) execFileSync(process.execPath, [join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'build', '--outDir', build, '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });

const opened = [];
try {
  const ui = await open(opened, { build: join(build, 'main/index.js') });
  await ui.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
  for (const route of routes) {
    const before = ui.problems.length, asked = ui.mock.log.length;
    await ui.go('/' + route.replace('{zone}', ui.mock.db.zones[0].id));
    await ui.page.waitForTimeout(200);
    await ui.page.locator('.loading').first().waitFor({ state: 'detached', timeout: 4000 }).catch(() => console.log(`${route}: still loading`));
    await ui.page.waitForTimeout(550);
    if (full) await ui.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, Math.min(3000, await ui.page.evaluate(() => innerHeight - document.querySelector('.main').clientHeight + document.querySelector('.main').scrollHeight))]);
    const file = join(work, `${route.replace(/[^\w-]+/g, '-') || 'home'}-${width}.jpg`);
    await ui.page.screenshot({ path: file, type: 'jpeg', quality: 80 });
    const report = await ui.page.evaluate(() => {
      const main = document.querySelector('.main'), out = [];
      if (main && main.scrollWidth > main.clientWidth + 1) out.push(`the page scrolls sideways by ${main.scrollWidth - main.clientWidth}px`);
      for (const e of document.querySelectorAll('.hero-foot, .hero-tabs, .hero-bar, .card, .card-head, .btn, .tab, dialog[open]')) if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX === 'visible') out.push(`${e.className || e.tagName} is wider than its box: "${e.textContent.slice(0, 50)}"`);
      for (const e of document.querySelectorAll('[role="alert"]')) out.push(`error shown: ${e.textContent.slice(0, 160)}`);
      return out;
    });
    console.log(`${file}\n${[...report, ...ui.problems.slice(before)].map((l) => `  - ${l}`).join('\n') || '  nothing suspicious'}`);
    if (full) await ui.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
  }
} finally {
  for (const ui of opened) await ui.close();
}
