import { createHash } from 'node:crypto';
import type { ApiRequest, ApiResponse, Query, Target, WatchKind, WatchLook } from '../shared/types';
import { Refused } from './refused';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** For certificates, this only finds the domains whose day is over. */
const EVERY: Record<WatchKind, number> = { builds: 5 * MINUTE, tunnels: 5 * MINUTE, nameservers: 30 * MINUTE, certificates: HOUR };
/** The certificates of one domain. Less than 24 hours, for somebody who starts the app a little earlier every morning. */
const DAILY = 20 * HOUR;
export const WATCHED = Object.keys(EVERY) as WatchKind[];
/** When a part of a look failed. */
const AGAIN = 15 * MINUTE;
/**
 * Cloudflare takes 1,200 requests in five minutes from one person, the dashboard and other programs
 * included. With this pause between any two, no more than 150 of them come from here.
 */
const APART = 2000;
/** Cloudflare refuses everything for five minutes once there were too many. */
const REST = 10 * MINUTE;
/** Events from the same time become one message. */
const GATHER = 15_000;
/** A tunnel that restarts is back within this time. */
const RESTART = 2 * MINUTE;
/** The same tunnel is told at most once in this time, however often it comes and goes. */
const CALM = HOUR;
/** After this many domains whose certificates the token may not read, the others of the account are not tried. */
const ENOUGH = 3;

export interface Notice {
  title: string;
  body: string;
  target: Target;
}

/** What was wrong at the last look, by what Cloudflare calls the thing. There are no names in here. */
type Known = Record<string, { on: boolean; id?: string; told?: number }>;
/** `at` is only there for what is looked at once a day. */
interface Seen { at?: number; known: Known }
/** By login, kind, and account or domain. */
export type Memory = Record<string, Partial<Record<WatchKind, Record<string, Seen>>>>;

interface Client {
  request<T>(req: ApiRequest, token?: string, cancel?: AbortSignal): Promise<ApiResponse<T>>;
}

interface Tools {
  clock: { now(): number; wait(ms: number): Promise<void> };
  store: { read(): Memory; write(memory: Memory): void };
  online(): boolean;
  tell(notice: Notice): void;
  /** The state is another one now. */
  changed(): void;
}

interface Problem {
  /** Tells two events of the same thing apart, such as two failed builds. Without it, an event is over when the thing is fine again. */
  id?: string;
  title: string;
  body: string;
  page: string[];
}
interface Thing { key: string; name: string; problem?: Problem }
type News = Problem & { kind: WatchKind; name: string; account: string };
interface Account { id: string; name: string }

/** One login while it is in use. */
interface Turn {
  login: string;
  client: Client;
  over: AbortController;
  looks: Partial<Record<WatchKind, WatchLook>>;
  /** What is looking at Cloudflare right now, and when the others did so last. */
  busy: Set<WatchKind>;
  last: Partial<Record<WatchKind, { at: number; wait: number }>>;
  /** What the token may not read: a kind, or a kind in an account or domain. */
  closed: Set<string>;
  accounts?: { at: number; list: Promise<Account[]> };
  rest?: number;
  news: News[];
}

/** The token may not read this. */
class Closed extends Refused {
  constructor(res: ApiResponse, readonly needs: string) { super(res); }
}

/** Also true if the clock of the computer was set back. */
const over = (since: number | undefined, wait: number, now: number) => since === undefined || Math.abs(now - since) >= wait;

/**
 * Looks at Cloudflare from time to time, and tells what went wrong since the last look. It only ever
 * reads, for the login in use, and only what the person has turned on.
 */
export class Watch {
  #on: Partial<Record<WatchKind, boolean>> = {};
  #memory: Memory;
  #saved = '';
  #turn?: Turn;
  /** Every request waits for the one before, whatever it is about. */
  #line: Promise<unknown> = Promise.resolve();

  constructor(private readonly tools: Tools) {
    this.#memory = this.#load();
  }

  get looks() { return this.#turn?.looks ?? {}; }

  /** What is turned off is forgotten, so that it starts with a first look when it is turned on again. */
  set(on: Record<WatchKind, boolean>) {
    const off = WATCHED.filter((kind) => this.#on[kind] && !on[kind]);
    this.#on = { ...on };
    for (const kind of off) {
      for (const kinds of Object.values(this.#memory)) delete kinds[kind];
      if (!this.#turn) continue;
      delete this.#turn.looks[kind];
      delete this.#turn.last[kind];
      for (const what of [...this.#turn.closed]) if (what.startsWith(kind)) this.#turn.closed.delete(what);
      this.#turn.news = this.#turn.news.filter((n) => n.kind !== kind);
    }
    if (off.length) this.#save();
    return this.tick();
  }

  /** From here on, only this login counts. What was not told about the one before stays untold until it is in use again. `logins` are all that are saved. */
  begin(login: string | null, client?: Client, logins: string[] = []) {
    this.#turn?.over.abort();
    this.#turn = undefined;
    this.#memory = this.#load();
    if (!login || !client) return;
    this.#memory = Object.fromEntries(Object.entries(this.#memory).filter(([id]) => id === login || logins.includes(id)));
    this.#save();
    this.#turn = { login, client, over: new AbortController(), looks: {}, busy: new Set(), last: {}, closed: new Set(), news: [] };
  }

  /** What belongs to a login that is not saved any more. */
  forget(login: string) {
    delete this.#memory[login];
    this.#save();
  }

  #load() {
    const memory = this.tools.store.read();
    this.#saved = JSON.stringify(memory);
    return memory;
  }

  /** Waits for the message about what is new: if the app ends before that, it is still new after the next start. */
  #save() {
    const text = JSON.stringify(this.#memory);
    if (this.#turn?.news.length || text === this.#saved) return;
    this.#saved = text;
    this.tools.store.write(this.#memory);
  }

  /** Called every minute. Looks at what is due. */
  async tick() {
    const turn = this.#turn, now = this.tools.clock.now();
    if (!turn || !this.tools.online() || !over(turn.rest, REST, now)) return;
    await Promise.all(WATCHED.filter((kind) => this.#on[kind] && !turn.busy.has(kind) && !turn.closed.has(kind) && over(turn.last[kind]?.at, turn.last[kind]?.wait ?? 0, now)).map((kind) => this.#look(turn, kind)));
  }

  async #look(turn: Turn, kind: WatchKind) {
    const look: WatchLook = { wrong: [], refused: turn.looks[kind]?.refused ?? [], some: false };
    turn.busy.add(kind);
    try {
      await this.#read[kind](turn, look);
    } catch (error) {
      if (error instanceof Closed) turn.closed.add(kind);
      if (!turn.over.signal.aborted) this.#note(turn, look, error);
    }
    turn.busy.delete(kind);
    if (turn.over.signal.aborted || !this.#on[kind]) return;
    const now = this.tools.clock.now();
    turn.looks[kind] = { ...look, at: look.at ?? now, wrong: [...new Set(look.wrong)] };
    turn.last[kind] = { at: now, wait: look.error ? Math.min(AGAIN, EVERY[kind]) : EVERY[kind] };
    if (turn.news.length) this.#say(turn);
    else this.#save();
    this.tools.changed();
  }

  /** Keeps why something could not be read. */
  #note(turn: Turn, look: WatchLook, error: unknown) {
    if (error instanceof Closed) {
      if (!look.refused.some((r) => r.needs === error.needs)) look.refused = [...look.refused, { needs: error.needs, said: error.message }];
      return;
    }
    look.error = (error as Error).message;
    if ((error as Partial<Refused>).status === 429) turn.rest = this.tools.clock.now();
  }

  /** Reads one account or domain, and compares it with the last look. The first look only remembers. */
  async #part(turn: Turn, look: WatchLook, kind: WatchKind, account: string, scope: string, read: () => Promise<Thing[]>) {
    if (turn.closed.has(`${kind} ${scope}`)) return false;
    let things: Thing[];
    try {
      things = await read();
    } catch (error) {
      // Without a connection, or after a second failure, the rest can wait for the next look.
      if (turn.over.signal.aborted || !(error instanceof Refused) || [0, 429].includes(error.status) || (look.error && !(error instanceof Closed))) throw error;
      if (error instanceof Closed) turn.closed.add(`${kind} ${scope}`);
      this.#note(turn, look, error);
      return false;
    }
    if (!this.#on[kind]) throw new Error('Turned off');
    look.some = true;
    const now = this.tools.clock.now();
    const seen = ((this.#memory[turn.login] ??= {})[kind] ??= {});
    const before = seen[scope]?.known;
    // Also what is not in the list any more, in case that it comes back.
    const known: Known = Object.fromEntries(Object.entries(before ?? {}).map(([key, old]) => [key, { ...old, on: false }]));
    for (const { key, name, problem } of things) {
      if (!problem) continue;
      look.wrong.push(name);
      const old = before?.[key];
      if (!before || (problem.id ? old?.id === problem.id : old?.on)) known[key] = { ...old, id: problem.id, on: true };
      // Otherwise it was told a moment ago. If it is still so later, the next look tells it.
      else if (problem.id || over(old?.told, CALM, now)) {
        known[key] = { id: problem.id, on: true, told: now };
        turn.news.push({ ...problem, kind, name, account });
      }
    }
    seen[scope] = kind === 'certificates' ? { at: now, known } : { known };
    look.at = now;
    return true;
  }

  #say(turn: Turn) {
    void this.tools.clock.wait(GATHER).then(() => {
      if (turn.over.signal.aborted) return;
      const news = turn.news.splice(0);
      this.#save();
      if (news.length) this.tools.tell(message(news));
    });
  }

  async #ask<T>({ client, over: { signal } }: Turn, needs: string, path: string, query?: Query): Promise<ApiResponse<T>> {
    const before = this.#line;
    this.#line = before.then(() => this.tools.clock.wait(APART));
    await before;
    signal.throwIfAborted();
    const res = await client.request<T>({ path, query }, undefined, signal);
    signal.throwIfAborted();
    if (res.ok) return res;
    throw [401, 403].includes(res.status) || res.errors.some((e) => e.code === 10000 || e.code === 9109) ? new Closed(res, needs) : new Refused(res);
  }

  async #all<T>(turn: Turn, needs: string, path: string, size: number, query?: Query): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const { result, resultInfo: { total_pages: pages, total_count: count } = {} } = await this.#ask<T[]>(turn, needs, path, { ...query, page, per_page: size });
      items.push(...(result ?? []));
      if (!result?.length || (pages !== undefined ? page >= pages : count !== undefined ? items.length >= count : result.length < size)) return items;
    }
  }

  #zones = (turn: Turn) => this.#all<Zone>(turn, 'Zone', '/zones', 50);

  /** A token that is limited to domains may list no account, so the owners of those domains are used. */
  #accounts(turn: Turn): Promise<Account[]> {
    const now = this.tools.clock.now();
    if (!turn.accounts || over(turn.accounts.at, HOUR, now)) {
      const listed = turn.closed.has('accounts') ? Promise.resolve([]) : this.#all<Account>(turn, 'Account Settings', '/accounts', 50).catch((error) => {
        if (!(error instanceof Closed)) throw error;
        turn.closed.add('accounts');
        return [];
      });
      const list = listed.then(async (accounts) => accounts.length ? accounts : [...new Map((await this.#zones(turn)).map((z) => [z.account.id, z.account])).values()]);
      turn.accounts = { at: now, list };
      list.catch(() => { if (turn.accounts?.list === list) turn.accounts = undefined; });
    }
    return turn.accounts.list;
  }

  #read: Record<WatchKind, (turn: Turn, look: WatchLook) => Promise<void>> = {
    builds: async (turn, look) => {
      for (const { id } of await this.#accounts(turn)) {
        const path = `/accounts/${encodeURIComponent(id)}`;
        await this.#part(turn, look, 'builds', id, `pages ${id}`, async () => (await this.#all<Project>(turn, 'Pages', `${path}/pages/projects`, 10)).map(ofProject));
        await this.#part(turn, look, 'builds', id, `workers ${id}`, async () => {
          const { result } = await this.#ask<Script[]>(turn, 'Workers Scripts', `${path}/workers/scripts`);
          const scripts = (result ?? []).filter((s) => s.tag), things: Thing[] = [];
          // More of them are refused.
          for (let i = 0; i < scripts.length; i += 20) {
            const some = scripts.slice(i, i + 20);
            const { result: latest } = await this.#ask<{ builds?: Record<string, Build> }>(turn, 'Workers CI', `${path}/builds/builds/latest`, { external_script_ids: some.map((s) => s.tag).join(',') });
            things.push(...some.map((s) => ofWorker(s, latest?.builds?.[s.tag])));
          }
          return things;
        });
      }
    },
    tunnels: async (turn, look) => {
      for (const { id } of await this.#accounts(turn)) {
        await this.#part(turn, look, 'tunnels', id, id, async () => (await this.#all<Tunnel>(turn, 'Cloudflare Tunnel', `/accounts/${encodeURIComponent(id)}/cfd_tunnel`, 100, { is_deleted: false })).map((t) => ofTunnel(t, this.tools.clock.now())));
      }
    },
    nameservers: async (turn, look) => {
      const zones = await this.#zones(turn);
      for (const account of new Set(zones.map((z) => z.account.id))) {
        await this.#part(turn, look, 'nameservers', account, account, async () => zones.filter((z) => z.account.id === account).map(ofZone));
      }
    },
    certificates: async (turn, look) => {
      const closed: Record<string, number> = {}, open = new Set<string>();
      for (const zone of await this.#zones(turn)) {
        const { id, account, status } = zone;
        if (status !== 'active') continue;
        const last = this.#memory[turn.login]?.certificates?.[id];
        if (last && !over(last.at, DAILY, this.tools.clock.now())) {
          look.some = true;
          look.at = Math.max(look.at ?? 0, last.at ?? 0);
          if (Object.values(last.known).some((k) => k.on)) look.wrong.push(zone.name);
          continue;
        }
        if (!open.has(account.id) && closed[account.id] >= ENOUGH) continue;
        if (await this.#part(turn, look, 'certificates', account.id, id, () => this.#certificates(turn, zone))) open.add(account.id);
        else if (turn.closed.has(`certificates ${id}`)) closed[account.id] = (closed[account.id] ?? 0) + 1;
      }
    },
  };

  async #certificates(turn: Turn, zone: Zone): Promise<Thing[]> {
    const path = `/zones/${encodeURIComponent(zone.id)}`, needs = 'SSL and Certificates', now = this.tools.clock.now();
    // Without a status, Cloudflare lists the ones in use.
    const things = (await this.#all<Pack>(turn, needs, `${path}/ssl/certificate_packs`, 50)).map((pack) => ofPack(pack, zone, now));
    if (['free', 'pro'].includes(zone.plan?.legacy_id ?? '')) return things;
    const own = await this.#all<Custom>(turn, needs, `${path}/custom_certificates`, 50).catch((error) => {
      // Other plans do not have any. What the token may do is known from the first list.
      if (error instanceof Refused && !error.passing) return [];
      throw error;
    });
    const listed = new Set(things.map((t) => t.key));
    return [...things, ...own.filter((c) => c.status === 'active').map((c) => ofPack({ ...c, type: 'legacy_custom', certificates: [c] }, zone, now)).filter((t) => !listed.has(t.key))];
  }
}

/* ---------- What Cloudflare answers, and what is wrong with it ---------- */

interface Zone { id: string; name: string; status: string; type?: string; account: Account; plan?: { legacy_id?: string } }
interface Project {
  id: string;
  name: string;
  latest_deployment?: { id: string; is_skipped?: boolean; latest_stage?: { status: string } | null; deployment_trigger?: { metadata?: Commit } } | null;
}
interface Commit { branch?: string; commit_message?: string }
interface Script { id: string; tag: string }
interface Build { build_uuid: string; build_outcome: string | null; build_trigger_metadata?: Commit | null }
interface Tunnel { id: string; name: string; status: string; conns_inactive_at?: string | null }
interface Certificate { id: string; expires_on?: string; signature?: string }
interface Pack { id: string; type: string; hosts?: string[]; validity_days?: number; certificates?: Certificate[] }
interface Custom extends Certificate { hosts?: string[]; status: string }

const what = ({ branch, commit_message: message }: Commit = {}) => [message?.split('\n')[0].slice(0, 120), branch && `(branch ${branch})`].filter(Boolean).join(' ') || 'Open it to see the log.';

function ofProject({ id, name, latest_deployment: d }: Project): Thing {
  const failed = d && !d.is_skipped && d.latest_stage?.status === 'failure';
  return { key: id, name, problem: failed ? { id: d.id, title: `Build failed: ${name}`, body: what(d.deployment_trigger?.metadata), page: ['pages', name] } : undefined };
}

const ofWorker = ({ id: name, tag }: Script, build?: Build): Thing => ({
  key: tag,
  name,
  problem: build?.build_outcome === 'fail' ? { id: build.build_uuid, title: `Build failed: ${name}`, body: what(build.build_trigger_metadata ?? {}), page: ['workers', name, 'deployments'] } : undefined,
});

function ofTunnel({ id, name, status, conns_inactive_at: since }: Tunnel, now: number): Thing {
  const age = now - Date.parse(since ?? '');
  const down = status === 'down' && !(age >= 0 && age < RESTART);
  return { key: id, name, problem: down ? { title: `Tunnel down: ${name}`, body: 'It has no connection to Cloudflare, so nobody can reach what is behind it.', page: ['tunnels', id] } : undefined };
}

const ofZone = ({ id, name, status, type }: Zone): Thing => ({
  key: id,
  name,
  problem: status === 'moved' ? { title: `${name} no longer points to Cloudflare`, body: type === 'partial' ? 'Cloudflare does not find the domain in DNS any more. Check it at your registrar.' : 'It uses other nameservers now. If you did not change them, check the domain at your registrar.', page: ['zones', id] } : undefined,
});

/** Cloudflare replaces the others by itself. */
const UPLOADED = ['sni_custom', 'legacy_custom', 'keyless', 'mh_custom'];

/**
 * How many days before the end something is wrong. Cloudflare only starts to replace certificates
 * that last two weeks or a month 3 and 7 days before their end.
 * https://developers.cloudflare.com/ssl/reference/certificate-validity-periods/
 */
const daysOf = ({ type, validity_days: days }: Pack) => (UPLOADED.includes(type) ? 14 : days === 14 ? 2 : days === 30 ? 6 : 14);

function ofPack(pack: Pack, zone: Zone, now: number): Thing {
  // There is one certificate for each kind of key. While Cloudflare replaces one, the old and the new one stand side by side.
  const ends = new Map<string, number>();
  for (const { signature = '', expires_on: end } of pack.certificates ?? []) ends.set(signature, Math.max(ends.get(signature) ?? 0, Date.parse(end ?? '') || 0));
  const end = Math.min(...[...ends.values()].filter(Boolean));
  const hosts = pack.hosts ?? [];
  const days = Math.ceil((end - now) / DAY);
  const names = hosts.length > 2 ? `${hosts.slice(0, 2).join(', ')} and ${hosts.length - 2} more` : hosts.join(', ') || zone.name;
  return {
    key: createHash('sha256').update(`${[...hosts].sort().join(' ')} ${end}`).digest('hex').slice(0, 16),
    name: zone.name,
    problem: end - now <= daysOf(pack) * DAY ? {
      title: `${end <= now ? 'Certificate has expired' : `Certificate expires in ${days} ${days === 1 ? 'day' : 'days'}`}: ${zone.name}`,
      body: `${names}. ${UPLOADED.includes(pack.type) ? 'You uploaded this certificate, so Cloudflare does not replace it.' : 'Cloudflare should have replaced this certificate by now.'}`,
      page: ['zones', zone.id, 'ssl'],
    } : undefined,
  };
}

/* ---------- Messages ---------- */

const MANY: Record<WatchKind, (n: number) => string> = {
  builds: (n) => `${n} builds failed`,
  tunnels: (n) => `${n} tunnels are down`,
  certificates: (n) => `${n} certificates expire soon`,
  nameservers: (n) => `${n} domains no longer point to Cloudflare`,
};

const list = (names: string[], most = 4) => {
  const all = [...new Set(names)];
  return all.length > most ? `${all.slice(0, most).join(', ')} and ${all.length - most} more` : all.join(', ');
};

/** One message for everything. Exported for tests. */
export function message(news: News[]): Notice {
  const [first] = news, { account } = first;
  const same = (of: (n: News) => string) => news.every((n) => of(n) === of(first));
  // A page of one thing, the list that all of them are in, or the overview.
  const page = same((n) => n.page.join('/')) ? first.page : same((n) => n.page[0]) ? [first.page[0]] : ['home'];
  const target = { account, page };
  if (news.length === 1) return { title: first.title, body: first.body, target };
  if (same((n) => n.kind)) return { title: MANY[first.kind](news.length), body: list(news.map((n) => n.name)), target };
  const lines = WATCHED.map((kind) => news.filter((n) => n.kind === kind)).filter((some) => some.length).map((some) => (some.length === 1 ? some[0].title : `${MANY[some[0].kind](some.length)}: ${list(some.map((n) => n.name), 2)}`));
  return { title: `Slopflare found ${news.length} problems`, body: lines.join('\n'), target };
}
