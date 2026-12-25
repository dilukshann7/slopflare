// Starts the packaged app, which always uses the real Cloudflare API, and checks that it
// loads and that Cloudflare turns away a made-up token. Usage: npm run dist && node test/e2e/packaged.mjs
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './exe.mjs';

// The overrides have to be ignored here: an installed app must only ever talk to Cloudflare, and to GitHub about new versions.
const { page, profile, stop } = await start(join(import.meta.dirname, '../../dist/win-unpacked/Slopflare.exe'), { SLOPFLARE_API_BASE: 'http://127.0.0.1:9/client/v4', SLOPFLARE_UPDATE_CONFIG: 'C:\\missing.yml' });
try {
  await page.getByLabel('Paste the token here').fill('slopflare-made-up-token-000000000000000');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const answer = await page.getByRole('alert').textContent();
  console.log(`Cloudflare answered: ${answer}`);
  assert.doesNotMatch(answer, /Could not reach/, 'the packaged app must reach the real API');
  assert.ok(!readdirSync(profile).includes('credentials.bin'));

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Updates' }).click();
  await page.getByRole('button', { name: 'Look for a new version' }).click();
  const result = page.locator('dialog[open]').locator('[role=status], [role=alert]').or(page.getByRole('heading', { name: /is available/ }));
  console.log(`GitHub answered: ${await result.first().textContent()}`);
  console.log('ok   packaged');
} finally {
  await stop();
}
