/** AI crawlers: who they are, what robots.txt says to them, and the security rule that blocks some of them. */
import { definition, toExpression, toGroups, type Condition, type Groups, type Rule, type Ruleset } from './rules';

export type Purpose = 'training' | 'search' | 'assistant' | 'engine';
export interface Crawler {
  /** Stands in its user agent. */
  id: string;
  name: string;
  operator: string;
  purpose: Purpose;
}
export const PURPOSES: Record<Purpose, string> = { training: 'Collects content for models', search: 'Finds pages for AI answers', assistant: 'Opens pages when a person asks', engine: 'Search engine' };
const crawler = (name: string, operator: string, purpose: Purpose, id = name): Crawler => ({ id, name, operator, purpose });
/** From developers.cloudflare.com/ai-crawl-control/reference/bots. No endpoint returns this list. */
export const CRAWLERS: Crawler[] = [
  crawler('GPTBot', 'OpenAI', 'training'), crawler('ChatGPT-User', 'OpenAI', 'assistant'), crawler('OAI-SearchBot', 'OpenAI', 'search'),
  crawler('ClaudeBot', 'Anthropic', 'training'), crawler('Claude-SearchBot', 'Anthropic', 'search'), crawler('Claude-User', 'Anthropic', 'assistant'),
  crawler('PerplexityBot', 'Perplexity', 'search'), crawler('Perplexity-User', 'Perplexity', 'assistant'),
  crawler('Googlebot', 'Google', 'engine'), crawler('Google-CloudVertexBot', 'Google', 'training'), crawler('BingBot', 'Microsoft', 'engine', 'bingbot'),
  crawler('Bytespider', 'ByteDance', 'training'), crawler('CCBot', 'Common Crawl', 'training'),
  crawler('Meta-ExternalAgent', 'Meta', 'training', 'meta-externalagent'), crawler('Meta-ExternalFetcher', 'Meta', 'assistant', 'meta-externalfetcher'), crawler('FacebookBot', 'Meta', 'training'),
  crawler('Applebot', 'Apple', 'search'), crawler('Amazonbot', 'Amazon', 'training'), crawler('DuckAssistBot', 'DuckDuckGo', 'assistant'), crawler('MistralAI-User', 'Mistral', 'assistant'),
];
/** Which crawler a user agent names. Anybody can claim to be one. */
export const crawlerOf = (agent: string): Crawler | undefined => { const text = agent.toLowerCase(); return CRAWLERS.find((c) => text.includes(c.id.toLowerCase())); };
/** A filter for all of them, as it stands in a question. */
export const ANY_CRAWLER = `OR: [${CRAWLERS.map((c) => `{ userAgent_like: ${JSON.stringify(`%${c.id}%`)} }`).join(', ')}]`;

/** Sites whose visitors come from an answer of an AI, from the same page of the documentation. */
export const REFERRERS: Record<string, string> = Object.fromEntries([['chatgpt.com', 'ChatGPT'], ['openai.com', 'OpenAI'], ['claude.ai', 'Claude'], ['anthropic.com', 'Anthropic'], ['perplexity.ai', 'Perplexity']].flatMap(([host, name]) => [[host, name], [`www.${host}`, name]]));

/* ---------- robots.txt ---------- */

export interface RobotRules { allow: string[]; disallow: string[]; crawlDelay?: number; contentSignals?: Record<string, 'yes' | 'no'> }
export interface Robots { status?: number; userAgents: Record<string, RobotRules>; sitemaps?: string[] }

/** The part of the file that a crawler has to follow: its own, or the one for everybody. */
export function rulesFor(robots: Robots | undefined, { id }: Pick<Crawler, 'id'>): RobotRules | undefined {
  const groups = Object.entries(robots?.userAgents ?? {}), own = groups.find(([name]) => name.trim().toLowerCase() === id.toLowerCase());
  return (own ?? groups.find(([name]) => name.trim() === '*'))?.[1];
}

/** A pattern of robots.txt: it matches from the start, * stands for anything, and $ for the end. */
export function matches(pattern: string, path: string): boolean {
  const ends = pattern.endsWith('$'), text = (ends ? pattern.slice(0, -1) : pattern).split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${text}${ends ? '$' : ''}`).test(path);
}

/** The line that forbids a path, or null. The longest line wins, and an allowed one if both are as long. */
export function forbids(rules: RobotRules | undefined, path: string): string | null {
  if (!rules || path === '/robots.txt') return null;
  const longest = (list: string[] | undefined) => (list ?? []).filter((p) => p && matches(p, path)).sort((a, b) => b.length - a.length)[0];
  const no = longest(rules.disallow), yes = longest(rules.allow);
  return no && (!yes || no.length > yes.length) ? no : null;
}

export type Said = 'open' | 'partly' | 'closed' | 'unknown';
export const SAID: Record<Said, [status: string, label: string]> = { open: ['active', 'Allowed'], partly: ['pending', 'Partly allowed'], closed: ['block', 'Not allowed'], unknown: ['unknown', 'Says nothing'] };
/** What robots.txt says to a crawler as a whole. */
export function saidTo(robots: Robots | undefined, to: Pick<Crawler, 'id'>): Said {
  // A file that does not exist allows everything.
  if (!robots) return 'unknown';
  const rules = rulesFor(robots, to), no = (rules?.disallow ?? []).filter(Boolean);
  if (!no.length) return Object.keys(robots.userAgents).length ? 'open' : 'unknown';
  return no.some((p) => p === '/' || p === '/*') && !rules!.allow.some(Boolean) ? 'closed' : 'partly';
}

export interface Read { count: number; path: string; host: string; crawler: Crawler }
/** What was read by whom. A crawler that comes with several user agents is still one. */
export function readsOf(groups: { count: number; dimensions: { agent: string; path: string; host: string } }[]): Read[] {
  const found = new Map<string, Read>();
  for (const { count, dimensions: { agent, path, host } } of groups) {
    const by = crawlerOf(agent), key = `${by?.id} ${host}${path}`, old = found.get(key);
    if (old) old.count += count;
    else if (by) found.set(key, { count, path, host, crawler: by });
  }
  return [...found.values()];
}
export interface Violation extends Read { line: string }
/** Requests for addresses that robots.txt forbids today. The file may have said something else at the time of the request. */
export const violations = (reads: Read[], files: Record<string, Robots>): Violation[] => reads.flatMap((r) => { const line = forbids(rulesFor(files[r.host], r.crawler), r.path); return line ? [{ ...r, line }] : []; }).sort((a, b) => b.count - a.count);

const SIGNALS: Record<string, string> = { search: 'search', 'ai-input': 'answers of an AI', 'ai-train': 'training' };
/** The content signals in the part for everybody, in words. */
export function signalsOf(robots: Robots | undefined): string | null {
  const signals = Object.entries(rulesFor(robots, { id: '*' })?.contentSignals ?? {}), names = (value: string) => signals.filter(([, v]) => v === value).map(([k]) => SIGNALS[k] ?? k).join(', ');
  return [names('yes') && `Yes to ${names('yes')}`, names('no') && `no to ${names('no')}`].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase()) || null;
}

/* ---------- The rule ---------- */

/** Cloudflare's own AI Crawl Control keeps everybody who is blocked in one custom rule with this name. */
export const RULE = 'AI Crawl Control';
export const findRule = (set: Pick<Ruleset, 'rules'> | null | undefined): Rule | undefined => set?.rules?.find((r) => r.description === RULE);

const AGENT = 'http.user_agent';
const isAgent = (c: Condition, id?: string) => c.field === AGENT && c.op === 'contains' && (id === undefined || c.values[0]?.toLowerCase() === id.toLowerCase());
export type Access = 'allow' | 'block' | 'partly';
export interface Blocks {
  /** Why this app cannot change the rule. */
  locked?: 'off' | 'other';
  of: (crawler: Pick<Crawler, 'id'>) => Access;
}
/** Who is blocked by the rule. A condition that somebody added keeps its meaning, and is then only shown. */
export function readBlocks(rule: Rule | undefined): Blocks {
  if (!rule) return { of: () => 'allow' };
  if (rule.enabled === false) return { locked: 'off', of: () => 'allow' };
  const groups = rule.action === 'block' ? toGroups(rule.expression) : null;
  if (!groups) return { locked: 'other', of: () => 'allow' };
  return { of: ({ id }) => (groups.some((g) => g.length === 1 && isAgent(g[0], id)) ? 'block' : groups.some((g) => g.some((c) => isAgent(c, id))) ? 'partly' : 'allow') };
}

export type Step = { kind: 'none' } | { kind: 'add'; rule: Record<string, unknown> } | { kind: 'change'; id: string; rule: Record<string, unknown> } | { kind: 'delete'; id: string };
/** How to block or allow one crawler, from the rule as Cloudflare has it now. Everybody else in it stays as they are. */
export function stepFor(rule: Rule | undefined, { id, name }: Pick<Crawler, 'id' | 'name'>, access: 'allow' | 'block'): Step {
  const blocks = readBlocks(rule), now = blocks.of({ id }), only: Groups = [[{ field: AGENT, op: 'contains', values: [id] }]];
  if (blocks.locked) throw new Error(`The rule “${RULE}” ${blocks.locked === 'off' ? 'is turned off' : 'was changed in a way that this page cannot read'}, so nothing was saved. Open it under Custom rules.`);
  if (now === 'partly') throw new Error(`The rule “${RULE}” has conditions of its own for ${name}, so nothing was saved. Change it under Custom rules.`);
  if (now === access) return { kind: 'none' };
  if (!rule) return { kind: 'add', rule: { action: 'block', description: RULE, expression: toExpression(only), enabled: true } };
  const groups = toGroups(rule.expression)!, next = access === 'block' ? [...groups, ...only] : groups.filter((g) => !(g.length === 1 && isAgent(g[0], id)));
  return next.length ? { kind: 'change', id: rule.id, rule: { ...definition(rule), expression: toExpression(next) } } : { kind: 'delete', id: rule.id };
}

/** What a site loses with a crawler, for the question before it is blocked. */
export function lossOf({ purpose, operator, name }: Crawler): string {
  if (purpose === 'engine') return `This is a search engine. Your pages can disappear from the results of ${operator === 'Microsoft' ? 'Bing' : operator}.`;
  if (purpose === 'search') return `${operator} uses it to find pages for its answers, so it may stop naming and linking your site.`;
  if (purpose === 'assistant') return `It opens a page because a person asked ${operator} for it. These people can no longer use your site there.`;
  return `${operator} uses ${name} to collect content for its models.`;
}
