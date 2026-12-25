import type { Login } from '../../../shared/types';

/** The main process shortens longer names. */
export const LONGEST_NAME = 60;

export const nameOf = ({ name, hint }: Pick<Login, 'name' | 'hint'>) => name || `Login ending ${hint}`;

/** The name of a login until the person changes it. Tokens can see several accounts. */
export const nameFrom = (accounts: { name: string }[]) =>
  (accounts.length > 1 ? `${accounts[0].name} and ${accounts.length - 1} more` : (accounts[0]?.name ?? ''));

export function nameProblem(name: string, logins: Login[], id?: string): string | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return 'Enter a name.';
  if (logins.some((l) => l.id !== id && nameOf(l).toLowerCase() === wanted)) return 'Another login has this name.';
  return null;
}

const DAY = 86_400_000;
const day = (time: number) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' });
/** Enough time to make a new token before the old one ends. */
const SOON = 14 * DAY;

export interface TokenState {
  text: string;
  tone?: 'warn' | 'bad';
}

/** What there is to know about a token before it is used. Null if Cloudflare told nothing. */
export function tokenState({ refused, expiresOn }: Pick<Login, 'refused' | 'expiresOn'>, now = Date.now()): TokenState | null {
  const end = Date.parse(expiresOn ?? '');
  // A date in the past says more than the refusal that follows from it.
  if (end <= now) return { text: `Expired on ${day(end)}`, tone: 'bad' };
  if (refused) return { text: 'Cloudflare does not accept it any more', tone: 'bad' };
  if (Number.isNaN(end)) return null;
  return { text: `Expires on ${day(end)}`, tone: end - now < SOON ? 'warn' : undefined };
}

/** What removing a login means. Its row offers a new token only if something is wrong with the old one. */
export const removalText = (login: Pick<Login, 'refused' | 'expiresOn'>, now?: number) =>
  `This removes the saved API token from this computer. The token itself stays valid until you delete it in Cloudflare. The pinned and recent pages of this login are removed as well.${tokenState(login, now)?.tone ? ' To keep them, choose New token instead.' : ''}`;

/* ---------- What the app remembers for a login ---------- */

/** Chosen account, last searches and pages, pins, and the security level of a domain before "Under Attack". Other settings, such as the theme, are for every login. */
const OWN = /^(account$|recent:|visited:|pins:|security-level:)/;
const USED = 'login';
const aside = (id: string) => `aside:${id}`;

/**
 * Puts away what was remembered for the login before, and brings back what belongs to this one.
 * What belongs to a login that is not saved any more is deleted.
 */
export function rememberFor(login = '', saved: string[] = [], store: Storage = localStorage) {
  const all = () => Object.keys(store);
  // Before 0.4, there was only one login.
  const before = store.getItem(USED) ?? login;
  if (before !== login) {
    const own = all().filter((key) => OWN.test(key)).map((key) => [key, store.getItem(key)] as const);
    if (own.length) store.setItem(aside(before), JSON.stringify(Object.fromEntries(own)));
    for (const [key] of own) store.removeItem(key);
    for (const [key, value] of Object.entries(read(store.getItem(aside(login))))) if (OWN.test(key) && typeof value === 'string') store.setItem(key, value);
    store.removeItem(aside(login));
  }
  store.setItem(USED, login);
  const kept = new Set(saved.map(aside));
  for (const key of all()) if (key.startsWith(aside('')) && !kept.has(key)) store.removeItem(key);
}

function read(text: string | null): Record<string, unknown> {
  try {
    return Object(JSON.parse(text ?? '{}'));
  } catch {
    return {};
  }
}

/* ---------- The menu at the top ---------- */

let menu: ((what: 'list' | 'renew') => void) | null = null;
/** For the menu itself: what it does when another part of the app asks for it. */
export function onLogins(open: typeof menu) {
  menu = open;
  return () => { menu = null; };
}
/** Opens the list of logins, or the page that gives the one in use a new token. */
export const openLogins = (what: 'list' | 'renew' = 'list') => menu?.(what);
