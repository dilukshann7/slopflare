import type { Row } from './resource';

/** The two kinds of pages that can be written here. The others need parts that only Cloudflare can fill in. */
export type Kind = 'identity_denied' | 'forbidden';
export const KINDS: [Kind, string, string][] = [
  ['identity_denied', 'Blocked after sign-in', 'For somebody who signed in, but whom no policy lets in.'],
  ['forbidden', 'Blocked without sign-in', 'For somebody who is refused before signing in, for example because of the country, the IP address or the device.'],
];
export const isKind = (type: string): type is Kind => type === 'identity_denied' || type === 'forbidden';

export interface BlockPage {
  uid: string;
  name: string;
  type: string;
  app_count?: number;
  custom_html?: string;
  /** Without a number, Cloudflare shows the HTML as it is and fills nothing in. */
  contract_version?: number;
  updated_at?: string;
}

export interface Finding {
  tier: string;
  message: string;
}

export interface Checked {
  errors?: Finding[];
  warnings?: Finding[];
  version: number;
}

export const STARTER = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Access denied</title>
    <style>
      body { font-family: system-ui, sans-serif; max-width: 34rem; margin: 15vh auto; padding: 0 1.5rem; line-height: 1.5; }
    </style>
  </head>
  <body>
    <h1>Access denied</h1>
    <p>You do not have access to {{ app.name }}. Ask your administrator if you need it.</p>
    {% if user.email %}
    <p>You are signed in as {{ user.email }}.</p>
    {% endif %}
    {% if ray_id %}
    <p>Tell your administrator this number: {{ ray_id }}</p>
    {% endif %}
  </body>
</html>
`;

/** What Cloudflare fills in, with made-up values for the preview. */
export const VARIABLES: [name: string, meaning: string, example: string][] = [
  ['app.name', 'Name of the application', 'Internal wiki'],
  ['user.email', 'Who is signed in', 'ana@example.com'],
  ['ray_id', 'Number to find the request in the logs', '8f2a1c4b7d3e9a60'],
];

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Nothing in the preview may run or load, whatever the page contains. The frame around it forbids the same. */
const LOCK = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">`;

/** The page as people see it, roughly: made-up values are filled in, and every part of a condition is shown. */
export function preview(html: string, filled: boolean): string {
  const text = filled
    ? html.replace(/\{%-?[^]*?-?%\}/g, '').replace(/\{\{-?\s*([\w.]+)?[^]*?-?\}\}/g, (_, name: string) => escape(VARIABLES.find(([v]) => v === name)?.[2] ?? ''))
    : html;
  return `<!doctype html>${LOCK}<style>a, area, button, summary { pointer-events: none }</style>${text.replace(/^\s*<!doctype[^>]*>/i, '')}`;
}

export function pageProblem(page: { name: string; html: string }, others: BlockPage[]): string | null {
  const name = page.name.trim();
  if (!name) return 'Enter a name.';
  if (others.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) return `There is already a page with the name ${name}. Every page needs a name of its own.`;
  if (!page.html.trim()) return 'Enter the HTML of the page.';
  if (/<script\b|<form\b|<[a-z][^>]*\son\w+\s*=/i.test(page.html)) return 'Cloudflare allows no scripts and no forms on these pages. Take them out first.';
  return null;
}

/** The pages of an application after one of them was put in or taken out. An application shows one page of each kind. */
export function assign(current: string[] | undefined, page: { uid: string; type: string }, all: { uid: string; type: string }[], use: boolean): string[] {
  const rest = (current ?? []).filter((uid) => uid !== page.uid && !(use && all.find((p) => p.uid === uid)?.type === page.type));
  return use ? [...rest, page.uid] : rest;
}

/** Where an application sends people of this kind instead of showing a page. */
export const ownAddress = (app: Row, type: string): string | undefined => (type === 'forbidden' ? app.custom_non_identity_deny_url : app.custom_deny_url) || undefined;
/** Kinds of applications that can have a block page. */
export const showsPages = (app: Row) => !['bookmark', 'infrastructure', 'app_launcher', 'warp', 'biso', 'dash_sso'].includes(app.type);

/* ---------- The look of the login page ---------- */

export interface Design {
  logo_path?: string;
  header_text?: string;
  footer_text?: string;
  background_color?: string;
  text_color?: string;
}
export const DESIGN: (keyof Design)[] = ['logo_path', 'header_text', 'footer_text', 'background_color', 'text_color'];

export function designProblem(d: Design): string | null {
  if (d.logo_path?.trim()) {
    try {
      if (new URL(d.logo_path.trim()).protocol !== 'https:') return 'The address of the logo has to start with https://.';
    } catch {
      return 'The address of the logo is not complete. It looks like https://example.com/logo.png.';
    }
  }
  for (const [key, name] of [['background_color', 'background'], ['text_color', 'text']] as const) if (d[key]?.trim() && !/^#[0-9a-f]{6}$/i.test(d[key].trim())) return `Write the color of the ${name} as # and six digits, such as #1f3a5f.`;
  return null;
}

/** All of the look at once, because Cloudflare asks for every part. Something that never had a value is left out. */
export function designBody(old: Row | undefined, next: Design): Row {
  const body: Row = { ...old };
  for (const key of DESIGN) {
    const value = next[key]?.trim() ?? '';
    if (value || old?.[key]) body[key] = value;
  }
  return body;
}
export const sameDesign = (a?: Row, b?: Row) => DESIGN.every((k) => (a?.[k] ?? '') === (b?.[k] ?? ''));

/** How well two colours can be told apart, from 1 to 21. From 4.5 on, ordinary text is easy to read. */
export function contrast(a: string, b: string): number {
  const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/* ---------- Signing keys ---------- */

export interface Keys {
  days_until_next_rotation?: number;
  key_rotation_interval_days?: number;
  last_key_rotation_at?: string;
}

/** Cloudflare publishes the current key and the one before it, and the old one stays valid for 7 days. */
export function rotateText(keys: Keys | undefined, team: string | undefined, now = Date.now()): string {
  const last = keys?.last_key_rotation_at ? Math.floor((now - Date.parse(keys.last_key_rotation_at)) / 86_400_000) : undefined;
  return [
    'Access signs the pass of everybody who signs in. From now on it uses a new key, and passes with the old key stay valid for 7 days.',
    `Your own servers may check these passes. One that keeps a copy of the old key refuses people until you give it the new one. One that loads the keys from ${team ? `https://${team}` : 'your team domain'}/cdn-cgi/access/certs each time goes on by itself.`,
    ...(last !== undefined && last < 7 ? [`The keys were already changed ${last < 1 ? 'today' : last === 1 ? 'yesterday' : `${last} days ago`}. Cloudflare publishes only the two latest keys, so people who signed in before that may have to sign in again.`] : []),
  ].join('\n\n');
}

export const intervalProblem = (text: string) => (/^\d+$/.test(text.trim()) && Number(text) >= 21 && Number(text) <= 365 ? null : 'Enter a number of days from 21 to 365.');

/* ---------- Sessions of a person ---------- */

export interface Session {
  expiration?: number;
  metadata?: { iat?: number; expires?: number; apps?: Record<string, { name?: string; hostname?: string }> };
}

export const sessionApps = (s: Session) => [...new Set(Object.values(s.metadata?.apps ?? {}).map((a) => a.name || a.hostname).filter(Boolean) as string[])];
