import { describe, expect, it } from 'vitest';
import { picture } from '../../src/main/picture';

const answering = (type: string, body: BodyInit, status = 200) => {
  const asked: [string, RequestInit][] = [];
  const get = (async (url: string, init: RequestInit) => { asked.push([url, init]); return new Response(body, { status, headers: { 'content-type': type } }); }) as unknown as typeof fetch;
  return { asked, get };
};
const place = 'https://imagedelivery.net/hash/id/public';

describe('pictures from the public servers of Cloudflare', () => {
  it('loads a small picture, without the token and without following another address', async () => {
    const { asked, get } = answering('image/jpeg; x=1', 'abc');
    expect(await picture('https://customer-abc123.cloudflarestream.com/v/thumbnails/thumbnail.jpg?height=108', get)).toEqual({ type: 'image/jpeg', base64: 'YWJj' });
    expect(asked[0][1].redirect).toBe('error');
    expect(asked[0][1].headers).toBeUndefined();
  });
  it.each(['http://imagedelivery.net/a', 'https://imagedelivery.net.example.com/a', 'https://example.com/a.jpg', 'https://customer-a.b.cloudflarestream.com/x', 'https://user:x@imagedelivery.net/a', 'https://imagedelivery.net:8443/a', 'file:///c:/a.png', 'x', 7, null])('never asks %s', async (address) => {
    const { asked, get } = answering('image/png', 'a');
    expect(await picture(address, get)).toBeNull();
    expect(asked).toHaveLength(0);
  });
  it('shows nothing else than small pictures', async () => {
    expect(await picture(place, answering('image/svg+xml', '<svg/>').get)).toBeNull();
    expect(await picture(place, answering('text/html', '<p>').get)).toBeNull();
    expect(await picture(place, answering('image/png', Buffer.alloc(3 * 1024 * 1024)).get)).toBeNull();
    expect(await picture(place, answering('image/png', 'no', 403).get)).toBeNull();
  });
});
