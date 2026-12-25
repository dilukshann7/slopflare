import type { ApiError } from '../../../shared/types';
import { SEARCH_WORDS } from './search-words';
import { permissionName } from './token';

/** Refusals with HTTP 403 that no permission changes: a product that is not turned on, another plan, or terms that were not accepted. */
const NOT_THE_TOKEN = new Set([10042, 5016, 5018, 5035, 3023, 3041]);

export class CfError extends Error {
  constructor(
    readonly errors: ApiError[],
    readonly status: number,
  ) {
    super(errors.map((e) => SEARCH_WORDS[e.message] ?? e.message).join('\n') || `HTTP ${status}`);
  }

  /** The token lacks a permission. Cloudflare answers 403 then, or 401/400 with these codes. */
  get denied() {
    // The analytics API says the first about figures that the plan leaves out. The second is about where the token may be used, the third about an account or domain that cannot send mail.
    if (this.rejected || this.errors.some((e) => NOT_THE_TOKEN.has(e.code ?? 0) || /does not have access to the path|cannot use the access token from|^email\.sending\.error/i.test(e.message))) return false;
    return this.status === 403 || this.errors.some((e) => e.code === 10000 || e.code === 9109);
  }

  /** The token itself is no longer accepted. */
  get rejected() {
    return this.errors.some((e) => /invalid (access|api) token/i.test(e.message));
  }

  /** R2 has to be added to an account before anything of it can be used. */
  get withoutR2() {
    return this.status === 403 && this.errors.some((e) => e.code === 10042);
  }
}

/** An error in words for the person who made a change. `needs` is the permission for it, as Cloudflare names it. */
export function explain(error: unknown, needs?: string): string {
  if (!(error instanceof CfError)) return error instanceof Error ? error.message : String(error);
  const answer = `Cloudflare answered: ${error.message}`;
  if (error.rejected) return `Cloudflare no longer accepts your API token. It may have expired or been deleted. Choose your login at the top, then paste a new token. ${answer}`;
  if (error.withoutR2) return `R2 is not turned on for this account. Turn it on in the Cloudflare dashboard. ${answer}`;
  if (!error.denied) return error.message;
  const name = needs && permissionName(needs, 'Edit');
  return `Your API token is not allowed to ${name?.endsWith(' Read') ? 'read' : 'change'} this. Add ${name ? `the permission ${name}` : 'the Edit permission for it'} in Cloudflare. ${answer}`;
}

/** Uploads and downloads run in the main process, which passes on only the text of an error. */
export const explainText = (message: string, needs?: string) => explain(message === 'Authentication error' ? new CfError([{ code: 10000, message }], 403) : new Error(message), needs);
