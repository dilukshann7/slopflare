import { describe, expect, it } from 'vitest';
import * as s from '../../src/renderer/src/lib/stream';

const HOST = 'https://customer-code.example.com';
const video = (extra: Partial<s.Video> = {}): s.Video => ({ uid: 'v1', created: '2026-12-01T10:00:00Z', ...extra });

describe('a video', () => {
  it('is named after its details, and otherwise after its ID', () => {
    expect(s.nameOf(video({ meta: { name: ' Tour ' } }))).toBe('Tour');
    expect(s.nameOf(video({ meta: { name: 7 } }))).toBe('v1');
  });
  it.each([[94.2, '1:34'], [4380, '1:13:00'], [0.2, '0:01'], [3599.6, '1:00:00'], [-1, '\u2013'], [undefined, '\u2013']])('%s seconds are %s', (n, text) => expect(s.length(n as number)).toBe(text));
  it.each([['1:30', 90], ['1:02:03', 3723], ['45', 45], ['1:75', null], ['', null], ['a', null], ['1:2:3:4', null]])('reads %s as %s', (text, n) => expect(s.secondsOf(text)).toBe(n));
  it('is asked for again only while something changes by itself', () => {
    expect(['queued', 'inprogress', 'downloading', 'live-inprogress'].every((state) => s.moves(video({ status: { state: state as s.VideoState } })))).toBe(true);
    expect([s.moves(video({ status: { state: 'ready' } })), s.moves(video({ status: { state: 'pendingupload' } })), s.moves(undefined)]).toEqual([false, false, false]);
  });
  it('tells how far it is', () => expect([s.progress(video({ status: { pctComplete: '43.000000' } })), s.progress(video({ status: { pctComplete: '' } })), s.progress(video())]).toEqual([43, null, null]));
  it('finds the address of the player', () => {
    expect(s.hostOf({ preview: `${HOST}/v1/watch` })).toBe(HOST);
    expect(s.hostOf({ preview: 'javascript:alert(1)', playback: { hls: `${HOST}/v1/manifest/video.m3u8` } })).toBe(HOST);
    expect(s.hostOf({ customerCode: 'abc' })).toBe('https://customer-abc.cloudflarestream.com');
    expect(s.hostOf({})).toBeUndefined();
  });
  it('writes the code for a website', () => {
    const code = s.embedCode(HOST, 'v1', { width: 1920, height: 1080, autoplay: true, loop: true });
    expect(code).toContain(`src="${HOST}/v1/iframe?autoplay=true&muted=true&loop=true"`);
    expect(code).toMatch(/height="1080"[\s\S]*width="1920"/);
    expect(s.embedCode(HOST, 'v1', { fluid: true, width: 1920, height: 1080 })).toContain('padding-top: 56.25%');
    expect(s.embedCode(HOST, 'v1', { fluid: true, width: -1, height: -1 })).toContain('padding-top: 56.25%');
  });
  it('asks for a small still', () => expect(s.stillOf(`${HOST}/v1/thumbnails/thumbnail.jpg?time=2s`, 270, 9)).toBe(`${HOST}/v1/thumbnails/thumbnail.jpg?time=9s&height=270&fit=clip`));
});

describe('the list of videos', () => {
  it('sends only the filters that are set', () => {
    expect(s.listQuery({ words: ' ', state: '' })).toEqual({ limit: 50, include_counts: true });
    expect(s.listQuery({ words: 'tour', state: 'ready', input: 'i1' }, 'T')).toEqual({ limit: 50, include_counts: true, search: 'tour', status: 'ready', live_input_id: 'i1', before: 'T' });
  });
  it('reads the number of all videos', () => {
    expect(s.readVideos('{"result":[{"uid":"a"}],"total":"1204"}')).toEqual({ videos: [{ uid: 'a' }], total: 1204 });
    expect(s.readVideos('{"result":null}')).toEqual({ videos: [], total: undefined });
  });
  it('goes on until a page is not full, and repeats the last moment so that nothing falls between two pages', () => {
    const page = Array.from({ length: 50 }, (_, i) => video({ uid: `v${i}`, created: `2026-12-01T10:00:${String(59 - i).padStart(2, '0')}Z` }));
    const next = s.nextBefore(page)!;
    expect(next).toBe('2026-12-01T10:00:10.001Z');
    expect(s.nextBefore(page, next)).toBe('2026-12-01T10:00:10Z');
    expect(s.nextBefore(page.slice(1))).toBeUndefined();
    expect(s.unique([[video({ uid: 'a' }), video({ uid: 'b' })], [video({ uid: 'b' }), video({ uid: 'c' })]]).map((v) => v.uid)).toEqual(['a', 'b', 'c']);
  });
});

describe('changes to a video', () => {
  it('takes only hosts as websites', () => {
    expect(s.originsOf('https://Example.com/shop\n*.example.net\n\nexample.com\nlocalhost:3000')).toEqual(['example.com', '*.example.net', 'localhost:3000']);
    expect(s.originsProblem('example.com\nnot a site')).toContain('not a site');
    expect(s.originsProblem('')).toBeNull();
    expect(s.changedOrigins('example.com', ['example.com'])).toBeUndefined();
    expect(s.changedOrigins('', ['example.com'])).toEqual([]);
    expect(s.changedOrigins('', null)).toBeUndefined();
  });
  it('sends the page details together, and nothing if they are the same', () => {
    const old = { title: 'Tour', share_link: null };
    expect(s.shareBody(s.shareDraft(old), old)).toBeNull();
    expect(s.shareBody({ ...s.shareDraft(old), logo: ' https://example.com/l.png ' }, old)).toEqual({ publicDetails: { title: 'Tour', share_link: '', channel_link: '', logo: 'https://example.com/l.png' } });
    expect(s.shareProblem({ ...s.shareDraft(), logo: 'javascript:alert(1)' })).toContain('the logo');
  });
  it('allows a deletion only 30 days after the upload', () => {
    const now = new Date(2026, 11, 20, 12).getTime(), day = 86_400_000;
    expect(s.firstDeletion(new Date(now - 100 * day).toISOString(), now)).toBe('2026-12-20');
    expect(s.firstDeletion(new Date(now).toISOString(), now)).toBe('2027-01-19');
    expect(s.deletionProblem('2027-01-18', new Date(now).toISOString(), now)).toContain('2027-01-19');
    expect(s.deletionProblem('2027-01-19', new Date(now).toISOString(), now)).toBeNull();
    expect(s.deletionProblem('', undefined, now)).toBe('Choose a day.');
    // The end of the day counts, so it is never earlier than Cloudflare allows.
    expect(Date.parse(s.deletionTime('2027-01-19'))).toBeGreaterThan(now + 30 * day);
    expect(s.dayOf(s.deletionTime('2027-01-19'))).toBe('2027-01-19');
  });
  it('checks a part that is cut out', () => {
    expect(s.clipProblem('0:10', '0:20', 94)).toBeNull();
    expect(s.clipProblem('0:20', '0:10', 94)).toContain('after the start');
    expect(s.clipProblem('0:10', '2:00', 94.2)).toContain('1:34');
    expect(s.clipProblem('x', '2:00')).toContain('1:30');
  });
  it('asks for links that Cloudflare accepts', () => {
    expect(s.tokenBody(1, false, 1000)).toEqual({ exp: 3601 });
    expect(s.tokenBody(24, true, 0)).toEqual({ exp: 86_340, downloadable: true });
  });
  it('checks captions before they are sent', () => {
    expect(s.vttProblem('WEBVTT\n\n00:00', 20)).toBeNull();
    expect(s.vttProblem('\uFEFFWEBVTT', 20)).toBeNull();
    expect(s.vttProblem('1\n00:00', 20)).toContain('WEBVTT');
    expect(s.vttProblem('WEBVTT', 10_000_001)).toContain('10 MB');
    expect([s.languageProblem('pt-BR'), s.languageProblem('en')]).toEqual([null, null]);
    expect(s.languageProblem('no such code')).toContain('pt-BR');
    expect(s.languageName('de')).toBe('German');
  });
  it('names a file that is downloaded', () => {
    expect(s.downloadName('All-hands, third quarter.mp4')).toBe('All-hands-third-quarter');
    expect(s.downloadName('???')).toBe('video');
    expect(s.downloadName('x'.repeat(300))).toHaveLength(120);
    expect(s.withName(`${HOST}/v1/downloads/default.mp4`, 'My tour')).toBe(`${HOST}/v1/downloads/default.mp4?filename=My-tour`);
  });
});

describe('a live input', () => {
  const full: s.LiveInput = {
    uid: 'i1', meta: { name: 'Stage', room: 4 }, enabled: true, preferLowLatency: true, deleteRecordingAfterDays: 45, defaultCreator: 'team', status: { current: { state: 'connected', ingestProtocol: 'rtmps', statusEnteredAt: '2026-12-20T10:00:00Z' } },
    recording: { mode: 'automatic', requireSignedURLs: false, allowedOrigins: ['example.com'], timeoutSeconds: 10, hideLiveViewerCount: true },
    rtmps: { url: 'rtmps://live.example.com/live/', streamKey: 'SECRET-1' }, srt: { url: 'srt://live.example.com:778', streamId: 'i1', passphrase: 'SECRET-2' }, webRTC: { url: `${HOST}/SECRET-3/webRTC/publish` },
    rtmpsPlayback: { streamKey: 'SECRET-4' }, srtPlayback: { passphrase: 'SECRET-5' }, webRTCPlayback: { url: `${HOST}/SECRET-6/webRTC/play` },
  };
  const view = s.withoutKeys(full);
  it('keeps no key in what the app remembers', () => {
    expect(JSON.stringify(view)).not.toContain('SECRET');
    expect(view.servers).toEqual({ rtmps: 'rtmps://live.example.com/live/', srt: 'srt://live.example.com:778' });
  });
  it('tells an encoder what it needs, and what of it is secret', () => {
    expect(s.connection(full, 'rtmps')).toEqual([['Server', 'rtmps://live.example.com/live/', false], ['Stream key', 'SECRET-1', true]]);
    expect(s.connection(full, 'srt').map(([label, , secret]) => [label, secret])).toEqual([['Server', false], ['Stream ID', false], ['Passphrase', true]]);
    expect(s.connection(full, 'webrtc')).toEqual([['Address for WHIP', `${HOST}/SECRET-3/webRTC/publish`, true]]);
    expect(s.connection({ uid: 'x' }, 'srt')).toEqual([]);
  });
  it('reads the state in both forms', () => {
    expect(s.liveState(view)).toMatchObject({ state: 'live', protocol: 'RTMPS', since: '2026-12-20T10:00:00Z' });
    expect(s.liveState({ status: 'reconnecting' }).state).toBe('waiting');
    expect(s.liveState({ status: null }).state).toBe('idle');
    expect(s.liveState({ status: 'brand_new_word' })).toMatchObject({ state: 'idle', text: expect.stringContaining('brand_new_word') });
    expect(s.liveState({ status: 'connected', enabled: false }).state).toBe('off');
  });
  it('sends nothing without a change', () => expect(s.liveBody(view, s.liveDraft(view))).toBeNull());
  it('sends everything with a change, because Cloudflare replaces the input', () => {
    expect(s.liveBody(view, { ...s.liveDraft(view), name: 'Main stage' })).toEqual({
      meta: { name: 'Main stage', room: 4 }, enabled: true, defaultCreator: 'team', preferLowLatency: true, deleteRecordingAfterDays: 45,
      recording: { mode: 'automatic', requireSignedURLs: false, allowedOrigins: ['example.com'], timeoutSeconds: 10, hideLiveViewerCount: true },
    });
  });
  it('sends null only to take something away', () => {
    expect(s.liveBody(view, { ...s.liveDraft(view), days: '' })).toMatchObject({ deleteRecordingAfterDays: null });
    const plain = s.withoutKeys({ uid: 'i2', recording: { mode: 'off', allowedOrigins: null } });
    expect(s.liveBody(plain, { ...s.liveDraft(plain), name: 'x' })).toEqual({ meta: { name: 'x' }, preferLowLatency: false, recording: { mode: 'off', requireSignedURLs: false, timeoutSeconds: 0, hideLiveViewerCount: false } });
  });
  it('checks the settings', () => {
    const d = s.liveDraft(view);
    expect(s.liveProblem(d)).toBeNull();
    expect(s.liveProblem({ ...d, days: '29' })).toContain('30 to 1096');
    expect(s.liveProblem({ ...d, timeout: '1.5' })).toContain('whole seconds');
    expect(s.liveProblem({ ...d, record: false })).toContain('Low latency');
  });
  it('gives advice only where something stands out', () => {
    expect(s.healthAdvice({ count: 0 })).toEqual([]);
    expect(s.healthAdvice({ count: 9, gop: 4000, longest: 4100, ratio: 0.4, rate: 6e6 })).toEqual([]);
    expect(s.healthAdvice({ count: 9, gop: 12_000, longest: 12_500, ratio: 1.4, rate: 20e6 })).toHaveLength(3);
    expect(s.eventHelp('ERR_GOP_OUT_OF_RANGE')).toContain('4 seconds');
    expect([s.isError('ERR_UNHEALTHY'), s.isError('connected')]).toEqual([true, false]);
  });
});
