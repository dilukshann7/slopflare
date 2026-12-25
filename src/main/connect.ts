import type { ApiResponse } from '../shared/types';
import type { CloudflareClient } from './client';

type Checked = { token: string; expiresOn?: string } | { error: string; detail?: string };

/** No answer, or one that says nothing about the token. */
const unclear = ({ status }: ApiResponse) => status === 0 || status === 429 || status >= 500;

/** Cloudflare's own words. Messages without a code are written by the client. */
function answer({ errors: [error] }: ApiResponse) {
  return error && (error.code === undefined ? error.message : `Cloudflare answered: ${error.message}`);
}

/** Asks Cloudflare whether a token works. If not, says what to do next. */
export async function checkToken(client: CloudflareClient, input: string): Promise<Checked> {
  const token = String(input).trim().replace(/^Bearer\s+/i, '');
  if (!/^[\x21-\x7e]{20,}$/.test(token)) return { error: 'This does not look like an API token. Copy it again completely.' };

  const verify = await client.request<{ status: string; expires_on?: string }>({ path: '/user/tokens/verify' }, token);
  if (verify.ok) {
    const status = verify.result?.status;
    if (status === 'active') return { token, expiresOn: verify.result?.expires_on };
    return {
      error:
        status === 'expired' ? 'This token has expired. Create a new one in Cloudflare.'
        : status === 'disabled' ? 'This token is turned off. Turn it on again in Cloudflare, or create a new one.'
        : 'This token does not work now. Check it in Cloudflare, or create a new one.',
      detail: status && `Cloudflare answered: ${status}`,
    };
  }

  // Tokens owned by an account cannot use that endpoint, so those count as valid if they can list
  // an account, or a domain when they are limited to domains.
  const tried: ApiResponse[] = [verify];
  if (verify.status !== 0 && verify.status !== 429) {
    for (const path of ['/accounts', '/zones']) {
      const list = await client.request<unknown[]>({ path, query: { per_page: 5 } }, token);
      if (list.ok && list.result?.length) return { token };
      tried.push(list);
    }
  }
  const failed = tried.find(unclear);
  if (failed) {
    return {
      error: failed.status === 0 ? 'Could not reach Cloudflare. Check your internet connection, then try again.' : 'Cloudflare could not check the token now. Wait a moment, then try again.',
      detail: answer(failed),
    };
  }
  if (tried.some((res) => res.ok)) return { error: 'This token cannot see any account or domain. Give it at least the permission Account Settings Read or Zone Read in Cloudflare.' };
  if (!token.startsWith('cfat_') && [400, 401, 403].includes(verify.status)) {
    return { error: 'Cloudflare does not know this token. Copy it again completely, or create a new one: Cloudflare shows a token only once.', detail: answer(verify) };
  }
  // The first answer only says that this is not a token of a user.
  return { error: 'Cloudflare did not accept this token, or it cannot see any account or domain. Copy it again completely, or check its permissions in Cloudflare.', detail: answer(tried[1]) };
}
