import { randomUUID } from 'node:crypto';
import type { Running } from '../shared/types';
import type { CloudflareClient } from './client';
import type { Moves } from './moves';
import type { Downloads } from './r2-download';
import type { Tails } from './tail';
import type { Uploads } from './uploads';

/** Everything that knows a token. */
interface Parts {
  client: CloudflareClient;
  tails: Tails;
  uploads: Uploads;
  downloads: Downloads;
  moves?: Moves;
}

type Tell = (channel: string, message: unknown) => void;

const OVER = 'This login is not in use any more.';

/**
 * One login, from the moment it is chosen until another one takes its place. Its parts are made for
 * its token alone. So work that began here can end late, but never with the token of another login.
 */
export class Session {
  /** The window that shows this login names it with every request. */
  readonly id = randomUUID();
  readonly client: CloudflareClient;
  readonly tails: Tails;
  readonly uploads: Uploads;
  readonly downloads: Downloads;
  readonly moves?: Moves;
  private readonly over = new AbortController();
  private readonly files = { sent: 0, saved: 0, imported: 0, exported: 0, read: 0 };
  /** Work with files that is not over yet, also while it still cleans up after it was stopped. */
  private readonly moving = new Set<Promise<unknown>>();

  constructor(readonly token: string, make: (tell: Tell) => Parts, private readonly reach: Tell) {
    ({ client: this.client, tails: this.tails, uploads: this.uploads, downloads: this.downloads, moves: this.moves } = make(this.tell));
  }

  /** Tells the window something. What still happens after the end stays here: the window shows another login then. */
  readonly tell: Tell = (channel, message) => {
    if (!this.over.signal.aborted) this.reach(channel, message);
  };

  /** Uploads that would stop with the app. */
  get running() {
    return this.uploads.running + this.files.sent + this.files.imported;
  }

  get publishing() {
    return this.uploads.publishing;
  }

  /** Files that are imported, which count as uploads too. */
  get importing() {
    return this.files.imported;
  }

  /** Downloads of several files and exports, which would stop too. */
  get saving() {
    return this.downloads.running + this.files.exported;
  }

  /** Whether to ask before the app ends. */
  get busy() {
    return this.running + this.saving > 0;
  }

  get work(): Running {
    return { uploads: this.running - this.importing, publishing: this.publishing, downloads: this.files.saved + this.files.exported, imports: this.importing || undefined };
  }

  /** Throws after the end, for work that waited for a person. */
  check() {
    this.over.signal.throwIfAborted();
  }

  /** Counts work with files, and stops it at the end. */
  async transfer<T>(kind: keyof Session['files'], work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.check();
    this.files[kind]++;
    const moving = (async () => work(this.over.signal))();
    this.moving.add(moving);
    try {
      return await moving;
    } finally {
      this.moving.delete(moving);
      this.files[kind]--;
    }
  }

  /** Stops everything, and waits until nothing half done is left. What that needs from Cloudflare is still asked with the token of this login. */
  async end(): Promise<void> {
    this.over.abort(new Error(OVER));
    await Promise.allSettled([this.tails.stopAll(), this.uploads.cancelAll(), ...this.moving]);
  }
}

/** Which login is in use, and what is left of those before. */
export class Sessions {
  current: Session | null = null;
  private readonly ending = new Set<Promise<void>>();

  constructor(private readonly open: (token: string) => Session) {}

  /** Ends the work of the login before, and starts with the next token, if there is one. */
  begin(token: string | null) {
    if (this.current) {
      const end = this.current.end().finally(() => this.ending.delete(end));
      this.ending.add(end);
    }
    this.current = token === null ? null : this.open(token);
  }

  /** The session that a window belongs to. Refuses windows of an earlier login: what they ask for is not meant for this one. */
  of(id: unknown): Session {
    if (!this.current) throw new Error('Not connected to Cloudflare');
    if (id !== this.current.id) throw new Error(OVER);
    return this.current;
  }

  /** Ends everything, and waits for it. */
  async end() {
    this.begin(null);
    await Promise.all(this.ending);
  }
}
