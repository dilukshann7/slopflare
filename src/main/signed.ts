import { isIP } from 'node:net';
import { DEFAULT_BASE } from './client';

/**
 * An address on another host that Cloudflare names for one file and a short time. It carries its own
 * signature, so whoever has it can use it: it is never shown or saved, and the token never goes there.
 */
export function signedAddress(given: unknown, base: string): string {
  const url = typeof given === 'string' && URL.canParse(given) ? new URL(given) : null;
  // Tests have one server for both.
  const fits = url && !url.username && !url.password && (base === DEFAULT_BASE
    ? url.protocol === 'https:' && !url.port && url.hostname.includes('.') && !url.hostname.startsWith('[') && !isIP(url.hostname) && !/\.(local|localhost|internal|lan)\.?$/.test(url.hostname)
    : url.origin === new URL(base).origin);
  if (!fits) throw new Error('Cloudflare named an address for the file that this app does not trust.');
  return url.href;
}
