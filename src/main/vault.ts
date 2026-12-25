import { app, safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AuthStatus } from '../shared/types';

export interface Checked {
  token: string;
  expiresOn?: string;
}

interface Saved extends Checked {
  id: string;
  /** Empty until the person or the app gives it one. */
  name: string;
}

/**
 * What credentials.bin holds, encrypted as a whole. One login is at the top, because that is where
 * versions 0.2 and 0.3 look for the only one that they know. The others are beside it.
 */
interface Content extends Saved {
  others: Saved[];
  /** The login at the top is not in use. It is there because those versions do not start without one. */
  idle?: true;
}

export const LONGEST_NAME = 60;
/** Files of versions 0.2 and 0.3 have one login without an ID. This one stays the same until the file is written again. */
const ONLY = 'first';

const usable = (value: unknown): value is Checked => typeof (value as Checked | null)?.token === 'string' && !!(value as Checked).token;
const tidy = (login: Checked & Partial<Saved>, id: string): Saved => ({ ...login, id: login.id || id, name: typeof login.name === 'string' ? login.name : '' });

/** Adds a number to a name that another login has already. */
export function freeName(name: string, taken: string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const start = name.trim().slice(0, LONGEST_NAME);
  if (!start || !used.has(start.toLowerCase())) return start;
  for (let n = 2; ; n++) {
    const next = `${start.slice(0, LONGEST_NAME - 4).trimEnd()} ${n}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/** A virus scanner or a backup may hold on to the file for a moment. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await work();
    } catch (error) {
      if (tries === 3 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise((done) => setTimeout(done, 50 * 2 ** tries));
    }
  }
}

/**
 * Holds the API tokens in the main process. On disk they are encrypted with a key that Windows
 * ties to the signed-in user (DPAPI). If the OS cannot encrypt, nothing is written.
 */
export class Vault {
  private logins: Saved[] = [];
  private active: string | null = null;
  /** Tokens that are in the file. The others last for this session only. */
  private stored = new Set<string>();
  /** Tokens that Cloudflare refused when they were last tried. */
  private readonly refused = new Set<string>();
  /** There is a file, but nobody can read it. It is only replaced when the person says so. */
  unreadable = false;
  private last: Promise<unknown> = Promise.resolve();
  readonly file = join(app.getPath('userData'), 'credentials.bin');

  /** Reads the file. Logins that could not be written because it was unreadable stay beside those that it holds. */
  load() {
    return this.inTurn(async () => {
      const mine = this.unreadable ? this.logins : [], inUse = this.unreadable ? this.active : null;
      this.logins = [];
      this.active = null;
      this.stored.clear();
      this.unreadable = false;
      try {
        const data = await patiently(() => readFile(this.file));
        // This is how older versions remove a token from a file that they cannot delete.
        if (!data.length) return;
        const { others = [], idle, ...top } = JSON.parse(safeStorage.decryptString(data)) as Partial<Content>;
        if (!usable(top) || !Array.isArray(others)) throw new Error('Not a list of logins');
        this.logins = [tidy(top, ONLY), ...others.filter(usable).map((login) => tidy(login, randomUUID()))];
        this.active = idle ? null : this.logins[0].id;
        this.stored = new Set(this.logins.map((l) => l.token));
      } catch (error) {
        // Damaged, made by another Windows user, or in use by another program.
        this.unreadable = (error as NodeJS.ErrnoException).code !== 'ENOENT';
      }
      for (const login of mine) {
        const same = this.owner(login.token);
        if (!same) this.logins = [...this.logins, { ...login, name: freeName(login.name, this.logins.map((l) => l.name)) }];
        if (login.id === inUse) this.active = same?.id ?? login.id;
      }
      if (mine.length) await this.write().catch(() => {});
    });
  }

  /** The token in use. */
  get token() {
    return this.logins.find((l) => l.id === this.active)?.token ?? null;
  }

  tokenOf(id: string) {
    return this.logins.find((l) => l.id === id)?.token;
  }

  /** The login that has this token already. */
  owner(token: string) {
    return this.logins.find((l) => l.token === token);
  }

  get tokens() {
    return this.logins.map((l) => l.token);
  }

  /** Keeps a token, in place of the one that the login `id` has, and uses it. If it cannot be written, it lasts for this session. */
  save({ token, expiresOn }: Checked, { id, name, replace }: { id?: string; name?: string; replace?: boolean } = {}) {
    return this.inTurn(async () => {
      const old = this.logins.find((l) => l.id === id), others = this.logins.filter((l) => l !== old);
      const login: Saved = { ...old, id: old?.id ?? randomUUID(), name: freeName(name || old?.name || '', others.map((l) => l.name)), token, expiresOn };
      this.logins = old ? this.logins.map((l) => (l === old ? login : l)) : [...this.logins, login];
      this.active = login.id;
      this.refused.delete(token);
      await this.write(replace).catch(() => {});
    });
  }

  /** Uses a login that is saved. */
  use(id: string) {
    return this.inTurn(async () => {
      if (!this.tokenOf(id)) throw new Error('This login is not saved any more.');
      this.active = id;
      await this.write().catch(() => {});
    });
  }

  rename(id: string, name: string) {
    return this.inTurn(async () => {
      const before = this.logins;
      this.logins = before.map((l) => (l.id === id ? { ...l, name: freeName(name, before.filter((o) => o !== l).map((o) => o.name)) || l.name } : l));
      await this.write().catch(() => {
        this.logins = before;
        throw new Error('The name could not be saved on this computer. Try again.');
      });
    });
  }

  /** Names the login in use after its account, unless it has a name. */
  suggestName(name: string) {
    return this.inTurn(async () => {
      const login = this.logins.find((l) => l.id === this.active);
      if (!login || login.name) return;
      this.logins = this.logins.map((l) => (l === login ? { ...l, name: freeName(name, this.logins.map((o) => o.name)) } : l));
      await this.write().catch(() => {});
    });
  }

  /** What Cloudflare says about a token now. It leaves `expiresOn` out if it did not tell. */
  learn(token: string, news: 'refused' | { expiresOn?: string }) {
    return this.inTurn(async () => {
      const login = this.owner(token);
      if (!login) return;
      if (news === 'refused') return void this.refused.add(token);
      this.refused.delete(token);
      if (!('expiresOn' in news) || login.expiresOn === news.expiresOn) return;
      this.logins = this.logins.map((l) => (l === login ? { ...l, expiresOn: news.expiresOn } : l));
      await this.write().catch(() => {});
    });
  }

  /** Forgets a login in any case. Rejects if its token is still on disk. */
  remove(id: string) {
    return this.inTurn(async () => {
      const token = this.tokenOf(id);
      this.logins = this.logins.filter((l) => l.id !== id);
      if (this.active === id) this.active = null;
      await this.write().catch((error) => {
        if (token && this.stored.has(token)) throw error;
      });
    });
  }

  /** One change after the other, so that none is based on an old list. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.last.then(work);
    this.last = turn.catch(() => {});
    return turn;
  }

  /** Everything is written to a second file first. The old one stays whole until that is done, whatever goes wrong. */
  private async write(replace = false) {
    if (this.unreadable && !replace) throw new Error('The saved logins cannot be read');
    const partial = `${this.file}.part`;
    if (this.logins.length) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows cannot encrypt the logins');
      const top = this.logins.find((l) => l.id === this.active) ?? this.logins[0];
      const content: Content = { ...top, others: this.logins.filter((l) => l !== top), ...(this.active === null && { idle: true }) };
      try {
        await mkdir(dirname(this.file), { recursive: true });
        // Older versions cannot read what the newer, asynchronous functions of safeStorage write.
        await writeFile(partial, safeStorage.encryptString(JSON.stringify(content)), { flush: true });
        await patiently(() => rename(partial, this.file));
      } catch (error) {
        await rm(partial, { force: true }).catch(() => {});
        throw error;
      }
    } else {
      await rm(partial, { force: true });
      // A file that cannot be deleted is emptied, which removes the token just as well.
      await rm(this.file, { force: true }).catch(() => writeFile(this.file, ''));
    }
    this.unreadable = false;
    this.stored = new Set(this.tokens);
  }

  status(): AuthStatus {
    return {
      connected: this.active !== null,
      login: this.active ?? undefined,
      logins: this.logins
        .map(({ id, name, token, expiresOn }) => ({ id, name, hint: token.slice(-4), expiresOn, persisted: this.stored.has(token), refused: this.refused.has(token) }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.hint.localeCompare(b.hint)),
      unreadable: this.unreadable ? this.file : undefined,
    };
  }
}
