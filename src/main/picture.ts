/** Stills of videos and sizes of pictures, from the public servers where Cloudflare delivers them. */
const HOSTS = /^(customer-[a-z\d-]+\.cloudflarestream\.com|videodelivery\.net|imagedelivery\.net)$/;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);
const MOST = 2 * 1024 * 1024;

/** Null for anything that is no small picture from one of these servers. The token is never sent there. */
export async function picture(address: unknown, get: typeof fetch): Promise<{ type: string; base64: string } | null> {
  if (typeof address !== 'string' || !URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !HOSTS.test(url.hostname)) return null;
  const res = await get(url.href, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!res.ok || !TYPES.has(type) || Number(res.headers.get('content-length')) > MOST) { res.body?.cancel().catch(() => {}); return null; }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += chunk.length) > MOST) return null;
    chunks.push(chunk);
  }
  return { type, base64: Buffer.concat(chunks).toString('base64') };
}
