/** What needs attention on a domain, most important first. */
import type { Row } from './resource';
import { ascii } from './tunnel';
import type { Zone } from './types';

export interface Issue {
  id: string;
  bad?: boolean;
  title: string;
  text: string;
  /** Where it can be changed, behind the domain in the address. "settings" is the window with the switches of the domain. */
  to: string[] | 'settings';
  action: string;
}
export interface Known {
  zone: Pick<Zone, 'name' | 'status' | 'paused'>;
  /** Settings by their ID. What could not be read is left out. */
  ssl?: unknown;
  level?: unknown;
  development?: unknown;
  certificates?: Row[];
  /** Open security insights by how serious they are. */
  insights?: { value: string; count: number }[];
  /** The last 24 hours. */
  requests?: number;
  /** From 0 to 1. */
  serverErrors?: number;
}

const DAY = 86_400_000;
/** Certificates that a person has to replace. Cloudflare renews all others. */
const BY_HAND = new Set(['sni_custom', 'mh_custom', 'legacy_custom', 'keyless']);
const covers = (pack: Row, name: string) => (pack.hosts as string[] | undefined)?.some((h) => ascii(h) === ascii(name));
/** The end of a pack: of its first certificate that expires. */
const endOf = (pack: Row): number => Math.min(...((pack.certificates as Row[] | undefined) ?? []).map((c) => Date.parse(c.expires_on)).filter((t) => !Number.isNaN(t)));

/** The certificate that visitors of the domain get the longest, or undefined. */
export function certificateOf(packs: Row[] | undefined, name: string): { ends: number; byHand: boolean } | undefined {
  const active = (packs ?? []).filter((p) => p.status === 'active' && covers(p, name)).map((p) => ({ ends: endOf(p), byHand: BY_HAND.has(p.type) })).filter((p) => Number.isFinite(p.ends));
  return active.sort((a, b) => b.ends - a.ends)[0];
}

export function issuesOf({ zone, ssl, level, development, certificates, insights, requests = 0, serverErrors = 0 }: Known, now = Date.now()): Issue[] {
  const list: Issue[] = [];
  // Before that, the page explains how to finish the setup.
  if (zone.status !== 'active') return list;
  if (zone.paused) list.push({ id: 'paused', bad: true, title: 'Cloudflare is paused', text: 'Visitors connect directly to your server. Caching, security and Cloudflare’s certificates do not work.', to: 'settings', action: 'Open settings' });
  if (requests >= 100 && serverErrors >= 0.01) list.push({ id: 'errors', bad: serverErrors >= 0.05, title: `${(serverErrors * 100).toFixed(serverErrors < 0.1 ? 1 : 0)}% of the requests failed`, text: 'In the last 24 hours, visitors got server errors. Look which pages and codes it were.', to: ['analytics', 'performance'], action: 'See errors' });
  if (ssl === 'off') list.push({ id: 'ssl', bad: true, title: 'Encryption is off', text: 'Browsers mark your site as not secure.', to: ['ssl', 'encryption'], action: 'Change encryption' });
  if (ssl === 'flexible') list.push({ id: 'ssl', title: 'The way to your server is not encrypted', text: 'Visitors see a lock, but Cloudflare talks to your server without encryption.', to: ['ssl', 'encryption'], action: 'Change encryption' });
  if (certificates && ssl !== 'off') {
    const best = certificateOf(certificates, zone.name), days = best && Math.floor((best.ends - now) / DAY);
    const waiting = certificates.some((p) => /^pending_(validation|issuance|deployment)$/.test(p.status) && covers(p, zone.name));
    if (days === undefined && !certificates.some((p) => p.status === 'active')) list.push({ id: 'certificate', bad: true, title: waiting ? 'The certificate is not ready yet' : 'There is no active certificate', text: waiting ? 'Until it is, browsers refuse to open your site over HTTPS.' : 'Browsers refuse to open your site over HTTPS.', to: ['ssl', 'edge'], action: 'See certificates' });
    else if (days !== undefined && days < (best!.byHand ? 30 : 7)) list.push({ id: 'certificate', bad: days < 7, title: days < 0 ? 'The certificate has expired' : `The certificate expires ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`, text: best!.byHand ? 'You uploaded it yourself, so Cloudflare cannot renew it.' : 'Cloudflare should have renewed it by now. Look whether something is in its way.', to: ['ssl', 'edge'], action: 'See certificates' });
  }
  const serious = (insights ?? []).filter((i) => /critical/i.test(i.value)).reduce((n, i) => n + i.count, 0);
  if (serious) list.push({ id: 'insights', bad: true, title: `${serious} serious security ${serious === 1 ? 'insight' : 'insights'}`, text: 'Cloudflare found something in the setup of this domain that attackers could use.', to: ['security', 'insights'], action: 'See insights' });
  if (level === 'under_attack') list.push({ id: 'attack', title: 'Under attack mode is on', text: 'Every visitor sees a check first, and apps without a browser cannot use your site.', to: 'settings', action: 'Open settings' });
  if (development === 'on') list.push({ id: 'development', title: 'Development mode is on', text: 'Nothing comes from the cache, so your server gets every request. It turns itself off after three hours.', to: 'settings', action: 'Open settings' });
  return list.sort((a, b) => Number(!!b.bad) - Number(!!a.bad));
}
