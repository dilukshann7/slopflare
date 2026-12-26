/** Turnstile widgets: what they may be, and the code that puts one into a page. */
import type { Row } from './resource.ts';

export interface Widget {
  sitekey: string;
  name: string;
  mode: string;
  domains: string[];
  clearance_level?: string;
  region?: string;
  bot_fight_mode?: boolean;
  ephemeral_id?: boolean;
  offlabel?: boolean;
  created_on?: string;
  modified_on?: string;
}
/** A change replaces the widget, so all of this is sent back. */
export const KEEP = ['bot_fight_mode', 'clearance_level', 'domains', 'ephemeral_id', 'mode', 'name', 'offlabel'];

export const MODES: [id: string, name: string, about: string][] = [
  ['managed', 'Managed', 'Cloudflare decides whether a visitor has to click a box. The best choice for most forms.'],
  ['non-interactive', 'Without a click', 'Visitors see the widget at work, but never have to do anything.'],
  ['invisible', 'Invisible', 'Visitors see nothing. Your privacy policy then has to name the Turnstile privacy addendum of Cloudflare.'],
];
export const CLEARANCE: [id: string, name: string, about: string][] = [
  ['no_clearance', 'Nothing', 'Solving the widget counts for this one form.'],
  ['jschallenge', 'JavaScript challenges', 'Security rules no longer send them challenges that run by themselves.'],
  ['managed', 'JavaScript and managed challenges', 'The two kinds that most rules use.'],
  ['interactive', 'Every challenge', 'Security rules send them no challenge of any kind. Rules that block still block.'],
];
export const modeName = (id?: string) => MODES.find(([m]) => m === id)?.[1] ?? id ?? '';

/** Cloudflare takes names without scheme, port, path and wildcard. */
export function hostsProblem(hosts: string[]): string | null {
  if (!hosts.length) return 'Enter at least one hostname.';
  for (const host of hosts) {
    if (host.includes('*')) return `Leave out the * of ${host}. Subdomains are always included.`;
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(host) || /[\s/?#@]/.test(host)) return `Enter only the hostname, such as example.com, instead of ${host}.`;
    if (/:\d*$/.test(host) && !/:.*:/.test(host)) return `Leave out the port of ${host}. The widget then works on every port.`;
  }
  return null;
}
/** For the form in the list. What Cloudflare has accepted before is not questioned. */
export const checkedHosts = (body: Row, { row }: { row?: Row } = {}): Row => {
  const problem = Array.isArray(body.domains) && JSON.stringify(body.domains) !== JSON.stringify(row?.domains) ? hostsProblem(body.domains) : null;
  if (problem) throw new Error(problem);
  return body;
};
/** Hostnames that belong to no domain of the account. Clearance has no effect there. */
export const foreignHosts = (hosts: string[], zones: { name: string }[]) => hosts.filter((h) => !zones.some((z) => h === z.name || h.endsWith(`.${z.name}`)));

/** A widget as it has to be sent, with one part of it changed. */
export const widgetBody = (widget: Widget, change: Partial<Widget>): Row => ({ ...Object.fromEntries(KEEP.flatMap((k) => { const v = widget[k as keyof Widget]; return v === undefined || v === null ? [] : [[k, v]]; })), ...change });

/* ---------- Code ---------- */

export interface Look { theme: 'auto' | 'light' | 'dark'; size: 'normal' | 'flexible' | 'compact'; action: string }
export const actionProblem = (action: string) => (/^[\w-]{0,32}$/.test(action) ? null : 'Use up to 32 letters, numbers, hyphens and underscores.');
const server = (region?: string) => (region === 'china' ? 'https://challenges.cloudflare-cn.com' : 'https://challenges.cloudflare.com');

/** What goes into the page. Only what differs from the usual is written. */
export function formCode({ sitekey, region }: Pick<Widget, 'sitekey' | 'region'>, { theme, size, action }: Look): string {
  const more = [theme !== 'auto' && ` data-theme="${theme}"`, size !== 'normal' && ` data-size="${size}"`, action && !actionProblem(action) && ` data-action="${action}"`].filter(Boolean).join('');
  return `<script src="${server(region)}/turnstile/v0/api.js" async defer></script>\n\n<form action="/sign-up" method="POST">\n  <!-- Your fields -->\n  <div class="cf-turnstile" data-sitekey="${sitekey}"${more}></div>\n  <button type="submit">Send</button>\n</form>`;
}

export type Language = 'js' | 'php' | 'python' | 'curl';
export const LANGUAGES: [Language, string][] = [['js', 'JavaScript'], ['php', 'PHP'], ['python', 'Python'], ['curl', 'curl']];
/** What the server does with the answer of the widget. The secret key is read from where secrets belong. */
export function serverCode(language: Language, region?: string): string {
  const url = `${server(region)}/turnstile/v0/siteverify`;
  switch (language) {
    case 'php': return `<?php\n$answer = file_get_contents('${url}', false, stream_context_create(['http' => [\n  'method' => 'POST',\n  'header' => 'Content-Type: application/x-www-form-urlencoded',\n  'content' => http_build_query([\n    'secret' => getenv('TURNSTILE_SECRET_KEY'),\n    'response' => $_POST['cf-turnstile-response'] ?? '',\n  ]),\n]]));\n\nif (!(json_decode($answer ?: '{}', true)['success'] ?? false)) {\n  http_response_code(403);\n  exit('Please try again.');\n}`;
    case 'python': return `import os\nimport requests\n\ndef is_human(form):\n    answer = requests.post('${url}', timeout=10, data={\n        'secret': os.environ['TURNSTILE_SECRET_KEY'],\n        'response': form.get('cf-turnstile-response', ''),\n    })\n    return answer.json().get('success', False)`;
    case 'curl': return `curl ${url} \\\n  -d "secret=$TURNSTILE_SECRET_KEY" \\\n  -d "response=TOKEN_FROM_THE_FORM"`;
    default: return `// form is the FormData of the request. In a Worker, the key comes from env instead of process.env.\nasync function isHuman(form) {\n  const answer = await fetch('${url}', {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/json' },\n    body: JSON.stringify({\n      secret: process.env.TURNSTILE_SECRET_KEY,\n      response: form.get('cf-turnstile-response'),\n    }),\n  });\n  return (await answer.json()).success === true;\n}`;
  }
}

/* ---------- Figures ---------- */

/** What Cloudflare counts, by the names in its list of Turnstile events. */
export const SOLVED = { alone: 'challenge_non_interactive_solved', click: 'challenge_interactive_solved' };
const SHOWN = 'challenge_issued', VALID = ['challenge_non_interactive_siteverify_solved', 'challenge_interactive_siteverify_solved', 'challenge_clearance_siteverify_solved'];
const REFUSED: Record<string, string> = { challenge_siteverify_failed_double_redemption: 'Used twice', challenge_siteverify_failed_invalid_token: 'Wrong or too old', challenge_siteverify_ratelimited: 'Too many questions at once', challenge_siteverify_failed_other: 'Another reason' };
export const refusalName = (event: string) => REFUSED[event] ?? event;
export const EVENTS = { shown: [SHOWN], solved: Object.values(SOLVED), valid: VALID, refused: Object.keys(REFUSED) };
export type Counted = keyof typeof EVENTS;

interface Group { count: number; dimensions: { event: string } }
export const countOf = (groups: Group[], what: Counted | string[]) => { const names = Array.isArray(what) ? what : EVENTS[what]; return groups.reduce((n, g) => (names.includes(g.dimensions.event) ? n + g.count : n), 0); };

export interface Place { id: string; shown: number; solved: number; unsolved: number }
/** How often the widget was shown and solved, by country, browser and so on. Samples can have more solved ones than shown ones. */
export function places(groups: (Group & { dimensions: { value: string | number } })[]): Place[] {
  const found = new Map<string, Place>();
  for (const { count, dimensions: { value, event } } of groups) {
    const id = String(value ?? ''), p = found.get(id) ?? { id, shown: 0, solved: 0, unsolved: 0 };
    if (event === SHOWN) p.shown += count; else if (EVENTS.solved.includes(event)) p.solved += count;
    found.set(id, p);
  }
  return [...found.values()].map((p) => ({ ...p, unsolved: Math.max(0, p.shown - p.solved) }));
}
