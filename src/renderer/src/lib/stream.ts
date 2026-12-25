/** Videos and live inputs of Stream: what Cloudflare answers, what it means, and what is sent back. */
import { dash, lines } from './format';

export type VideoState = 'pendingupload' | 'downloading' | 'queued' | 'inprogress' | 'ready' | 'error' | 'live-inprogress';

export interface Video {
  uid: string;
  meta?: Record<string, unknown>;
  status?: { state?: VideoState; pctComplete?: string; errorReasonCode?: string; errorReasonText?: string };
  /** In seconds. -1 as long as it is not known. */
  duration?: number;
  readyToStream?: boolean;
  size?: number;
  input?: { width?: number; height?: number };
  created?: string;
  uploaded?: string;
  modified?: string;
  creator?: string | null;
  customerCode?: string;
  preview?: string;
  thumbnail?: string;
  thumbnailTimestampPct?: number;
  playback?: { hls?: string; dash?: string };
  requireSignedURLs?: boolean;
  allowedOrigins?: string[] | null;
  scheduledDeletion?: string | null;
  liveInput?: string;
  clippedFrom?: string | null;
  watermark?: { uid?: string; name?: string } | null;
  publicDetails?: PublicDetails | null;
}
export interface PublicDetails { title?: string | null; share_link?: string | null; channel_link?: string | null; logo?: string | null }

export const STATES: Record<VideoState, string> = {
  ready: 'Ready', inprogress: 'Processing', queued: 'Waiting to be processed', downloading: 'Downloading', pendingupload: 'Waiting for the upload', 'live-inprogress': 'Live now', error: 'Failed',
};
export const stateName = (state?: string) => STATES[state as VideoState] ?? state ?? 'Unknown';

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
export const nameOf = (item: { uid: string; meta?: Record<string, unknown> }) => text(item.meta?.name) || item.uid;

/** 1:34 or 1:13:00. A dash as long as Cloudflare does not know it. */
export function length(seconds?: number): string {
  if (!seconds || seconds < 0) return dash;
  const s = Math.max(1, Math.round(seconds)), pad = (n: number) => String(n).padStart(2, '0');
  return s < 3600 ? `${Math.floor(s / 60)}:${pad(s % 60)}` : `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
/** "1:02:03", "2:03" or "123" in seconds. Null if it is none of them. */
export function secondsOf(input: string): number | null {
  const parts = input.trim().split(':');
  if (!input.trim() || parts.length > 3 || !parts.every((p) => /^\d+$/.test(p)) || parts.slice(1).some((p) => Number(p) > 59)) return null;
  return parts.reduce((n, p) => n * 60 + Number(p), 0);
}

/** What can be done about a video that failed. The text of Cloudflare says what happened. */
const HELP: Record<string, string> = {
  ERR_NON_VIDEO: 'Cloudflare could not read this file as a video. Export it again, for example as MP4 with H.264, and upload that file.',
  ERR_DURATION_EXCEED_CONSTRAINT: 'The video is longer than the limit that was set for this upload. Set a higher limit or upload a shorter one.',
  ERR_FETCH_ORIGIN_ERROR: 'Cloudflare could not download the file from its address. Check that everybody can open the address without logging in.',
  ERR_MALFORMED_VIDEO: 'The file is damaged. Export the video again and upload the new file.',
  ERR_DURATION_TOO_SHORT: 'A video has to be at least 0.1 seconds long.',
};
export const helpFor = (code?: string) => HELP[code ?? ''] ?? 'Upload the video again. If it fails again, contact the support of Cloudflare.';

const WORKING = new Set<string | undefined>(['queued', 'inprogress', 'downloading', 'live-inprogress']);
/** Whether something changes by itself soon, so that it is worth asking again. */
export const moves = (video?: Video) => WORKING.has(video?.status?.state);
/** There is something to watch. */
export const plays = (video?: Video) => !!video?.preview && (video.readyToStream || video.status?.state === 'live-inprogress');
export const progress = (video: Video) => { const n = Number.parseFloat(video.status?.pctComplete ?? ''); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null; };

/* ---------- Addresses ---------- */

/** The address of this account's player, such as https://customer-code.cloudflarestream.com. */
export function hostOf(item: Pick<Video, 'preview' | 'thumbnail' | 'playback' | 'customerCode'>): string | undefined {
  for (const url of [item.preview, item.thumbnail, item.playback?.hls, item.playback?.dash]) if (url && URL.canParse(url) && url.startsWith('https:')) return new URL(url).origin;
  return item.customerCode ? `https://customer-${item.customerCode}.cloudflarestream.com` : undefined;
}
export interface Player { fluid?: boolean; autoplay?: boolean; loop?: boolean; width?: number; height?: number }
/** `id` is that of a video or live input, or a token that stands for it. */
export function addressesOf(host: string, id: string) {
  const at = `${host}/${id}`;
  return { watch: `${at}/watch`, player: `${at}/iframe`, hls: `${at}/manifest/video.m3u8`, dash: `${at}/manifest/video.mpd`, picture: `${at}/thumbnails/thumbnail.jpg` };
}
const sizeOf = (n: number | undefined, or: number) => (n && n > 0 ? n : or);
/** The code for a website, as Cloudflare documents it. Browsers only start a video by themselves without sound. */
export function embedCode(host: string, id: string, { fluid, autoplay, loop, width, height }: Player = {}): string {
  const options = [autoplay && 'autoplay=true&muted=true', loop && 'loop=true'].filter(Boolean).join('&');
  const src = `${addressesOf(host, id).player}${options && `?${options}`}`, w = sizeOf(width, 1280), h = sizeOf(height, 720);
  const allow = 'allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;"\n  allowfullscreen="true"';
  if (!fluid) return `<iframe\n  src="${src}"\n  style="border: none"\n  height="${h}"\n  width="${w}"\n  ${allow}\n></iframe>`;
  return `<div style="position: relative; padding-top: ${Number(((h / w) * 100).toFixed(4))}%">\n  <iframe\n    src="${src}"\n    style="border: none; position: absolute; top: 0; left: 0; height: 100%; width: 100%"\n    ${allow.replace('\n', '\n  ')}\n  ></iframe>\n</div>`;
}
/** A small still of a video. Only the moment that was chosen for it is used, unless there is another one. */
export const stillOf = (url: string, height: number, second?: number) => { const u = new URL(url); u.searchParams.set('height', String(height)); u.searchParams.set('fit', 'clip'); if (second !== undefined) u.searchParams.set('time', `${second}s`); return u.href; };

/* ---------- The list ---------- */

export const VIDEO_PAGE = 50;
export interface VideoFilter { words: string; state: '' | VideoState; input?: string }
/** `before` is when the last video of the page before was created. */
export function listQuery({ words, state, input }: VideoFilter, before?: string): Record<string, string | number | boolean> {
  return { limit: VIDEO_PAGE, include_counts: true, ...(words.trim() && { search: words.trim() }), ...(state && { status: state }), ...(input && { live_input_id: input }), ...(before && { before }) };
}
/** Reads the whole answer, because the number of all videos stands beside the list and not where other lists have it. */
export function readVideos(body: string): { videos: Video[]; total?: number } {
  const { result, total } = JSON.parse(body) as { result?: Video[] | null; total?: number | string };
  const n = Number(total);
  return { videos: result ?? [], total: total === undefined || total === null || total === '' || !Number.isFinite(n) ? undefined : n };
}
/** Where the next page starts. Videos of the same moment could fall between two pages, so the answer may repeat some. */
export function nextBefore(page: Video[], before?: string): string | undefined {
  const last = page.at(-1)?.created;
  if (page.length < VIDEO_PAGE || !last) return undefined;
  const at = new Date(Date.parse(last) + 1).toISOString();
  return at === before ? last : at;
}
export const unique = <T extends { uid: string }>(lists: T[][]): T[] => [...new Map(lists.flat().map((v) => [v.uid, v])).values()];

/* ---------- Changes ---------- */

/** What an address in the list of allowed sites may look like: a host with a wildcard in front, or a port behind. */
const ORIGIN = /^(\*\.)?([a-z\d]([a-z\d-]*[a-z\d])?\.)*[a-z\d]([a-z\d-]*[a-z\d])?(:\d{1,5})?$/i;
/** People paste whole addresses. Cloudflare wants only the host. */
export const originsOf = (input: string) => [...new Set(lines(input).map((l) => l.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()))].filter(Boolean);
export function originsProblem(input: string): string | null {
  const wrong = originsOf(input).find((o) => !ORIGIN.test(o));
  return wrong ? `“${wrong}” is not a website. Enter one per line, such as example.com or *.example.com.` : null;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const changedOrigins = (input: string, old?: string[] | null) => { const now = originsOf(input); return same(now, old ?? []) ? undefined : now; };

const link = (value: string) => { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } };
export type ShareDraft = Record<'title' | 'share_link' | 'channel_link' | 'logo', string>;
export const shareDraft = (d?: PublicDetails | null): ShareDraft => ({ title: d?.title ?? '', share_link: d?.share_link ?? '', channel_link: d?.channel_link ?? '', logo: d?.logo ?? '' });
const LINKS: [keyof ShareDraft, string][] = [['share_link', 'the shared page'], ['channel_link', 'the channel'], ['logo', 'the logo']];
export const shareProblem = (d: ShareDraft) => { const wrong = LINKS.find(([key]) => d[key].trim() && !link(d[key].trim())); return wrong ? `Enter a full address for ${wrong[1]}, such as https://example.com.` : null; };
/** All four, because Cloudflare keeps them together. Null if nothing changed. */
export function shareBody(d: ShareDraft, old?: PublicDetails | null): { publicDetails: ShareDraft } | null {
  const next = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.trim()])) as ShareDraft;
  return same(next, shareDraft(old)) ? null : { publicDetails: next };
}

const DAY = 86_400_000;
/** The day in the calendar of this computer, as a date field wants it. */
export const dayOf = (iso?: string | null, now?: number) => { const d = iso ? new Date(iso) : now === undefined ? null : new Date(now); return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''; };
const endOfDay = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59).getTime(); };
/** Cloudflare keeps every video for at least 30 days after its upload, unless somebody deletes it. */
export const firstDeletion = (uploaded?: string, now = Date.now()) => dayOf(null, Math.max(now + DAY / 24, uploaded ? Date.parse(uploaded) + 30 * DAY : 0));
export const deletionProblem = (day: string, uploaded?: string, now = Date.now()) => (!/^\d{4}-\d\d-\d\d$/.test(day) ? 'Choose a day.' : day < firstDeletion(uploaded, now) ? `The first possible day is ${firstDeletion(uploaded, now)}.` : null);
export const deletionTime = (day: string) => new Date(endOfDay(day)).toISOString().replace(/\.\d+Z$/, 'Z');

/** A part of a video, in whole seconds. */
export function clipProblem(start: string, end: string, duration?: number): string | null {
  const from = secondsOf(start), to = secondsOf(end);
  if (from === null || to === null) return 'Enter both times as minutes and seconds, such as 1:30.';
  if (to <= from) return 'The end has to be after the start.';
  if (duration && duration > 0 && to > Math.ceil(duration)) return `This video is only ${length(duration)} long.`;
  return null;
}

/* ---------- Links for private videos ---------- */

export const TOKEN_TIMES: [string, string][] = [['1', '1 hour'], ['6', '6 hours'], ['24', '24 hours']];
/** Cloudflare makes tokens that last up to 24 hours. A minute less, because the clock here can be ahead. */
export const tokenBody = (hours: number, downloads: boolean, now = Date.now()) => ({ exp: Math.floor(now / 1000) + hours * 3600 - (hours >= 24 ? 60 : 0), ...(downloads && { downloadable: true }) });

/* ---------- Captions and downloads ---------- */

export interface Caption { language: string; label?: string; generated?: boolean; status?: 'ready' | 'inprogress' | 'error' }
export interface FileState { status?: 'ready' | 'inprogress' | 'error'; percentComplete?: number; url?: string }
/** What Cloudflare can listen to. */
export const SPOKEN = ['en', 'cs', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru'];
let names: Intl.DisplayNames | undefined;
export function languageName(code: string): string {
  names ??= new Intl.DisplayNames(['en'], { type: 'language' });
  try { return names.of(code) ?? code; } catch { return code; }
}
export function languageProblem(code: string): string | null {
  try { return Intl.getCanonicalLocales(code.trim()).length ? null : 'Enter the code of a language, such as en or pt-BR.'; } catch { return 'Enter the code of a language, such as en or pt-BR.'; }
}
export const MAX_CAPTIONS = 10_000_000;
export const vttProblem = (content: string, size: number) => (size > MAX_CAPTIONS ? 'This file is larger than 10 MB.' : /^\uFEFF?WEBVTT(\s|$)/.test(content) ? null : 'This is not a WebVTT file. Such a file starts with the word WEBVTT.');
/** Cloudflare takes letters, digits, hyphens and underscores, up to 120 of them. */
export const downloadName = (name: string) => name.replace(/\.[a-z\d]{2,4}$/i, '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120).replace(/-+$/, '') || 'video';
export const withName = (url: string, name: string) => { const u = new URL(url); u.searchParams.set('filename', downloadName(name)); return u.href; };

/* ---------- Live inputs ---------- */

export interface LiveInput {
  uid: string;
  meta?: Record<string, unknown>;
  created?: string;
  modified?: string;
  keysRotatedAt?: string | null;
  enabled?: boolean;
  /** Null or empty if nothing was ever sent. */
  status?: string | { current?: { state?: string; reason?: string; ingestProtocol?: string; statusEnteredAt?: string; statusLastSeen?: string } } | null;
  recording?: { mode?: 'off' | 'automatic'; requireSignedURLs?: boolean; allowedOrigins?: string[] | null; timeoutSeconds?: number; hideLiveViewerCount?: boolean };
  deleteRecordingAfterDays?: number | null;
  preferLowLatency?: boolean;
  defaultCreator?: string | null;
  playback?: { hls?: string; dash?: string };
  rtmps?: { url?: string; streamKey?: string };
  srt?: { url?: string; streamId?: string; passphrase?: string };
  webRTC?: { url?: string };
  rtmpsPlayback?: unknown;
  srtPlayback?: unknown;
  webRTCPlayback?: unknown;
}

/** What everybody may see. The rest is only asked for when somebody wants to see it. */
export type LiveView = Omit<LiveInput, 'rtmps' | 'srt' | 'webRTC' | 'rtmpsPlayback' | 'srtPlayback' | 'webRTCPlayback'> & { servers: { rtmps?: string; srt?: string } };
/** Takes out all keys, so that they never wait in the memory of the app. The addresses for WebRTC are keys themselves. */
export function withoutKeys({ rtmps, srt, webRTC: _in, rtmpsPlayback: _r, srtPlayback: _s, webRTCPlayback: _out, ...rest }: LiveInput): LiveView {
  return { ...rest, servers: { rtmps: rtmps?.url, srt: srt?.url } };
}

export type Way = 'rtmps' | 'srt' | 'webrtc';
/** What an encoder needs, as `[label, value, secret]`. */
export function connection(input: LiveInput, way: Way): [string, string, boolean][] {
  const { rtmps, srt, webRTC } = input;
  const rows: [string, string | undefined, boolean][] = way === 'rtmps' ? [['Server', rtmps?.url, false], ['Stream key', rtmps?.streamKey, true]]
    : way === 'srt' ? [['Server', srt?.url, false], ['Stream ID', srt?.streamId, false], ['Passphrase', srt?.passphrase, true]]
    : [['Address for WHIP', webRTC?.url, true]];
  return rows.filter((r): r is [string, string, boolean] => !!r[1]);
}

export type LiveState = 'live' | 'waiting' | 'trouble' | 'idle' | 'off';
const LIVE: Record<string, [LiveState, string]> = {
  connected: ['live', 'An encoder is connected.'],
  reconnected: ['live', 'The encoder was gone for a moment and is connected again.'],
  reconnecting: ['waiting', 'The encoder lost its connection. Cloudflare waits for it.'],
  new_configuration_accepted: ['live', 'The encoder is connected with changed settings.'],
  client_disconnect: ['idle', 'The encoder ended the last broadcast.'],
  ttl_exceeded: ['idle', 'The last broadcast reached the longest time that is allowed.'],
  failed_to_connect: ['trouble', 'The encoder tried to connect and could not.'],
  failed_to_reconnect: ['trouble', 'The encoder lost its connection and did not come back.'],
};
/** Cloudflare tells the state as a word, or as a word inside of `current`. */
export function liveState(input: Pick<LiveInput, 'status' | 'enabled'>): { state: LiveState; text: string; since?: string; protocol?: string } {
  if (input.enabled === false) return { state: 'off', text: 'Encoders cannot connect.' };
  const { status } = input, now = typeof status === 'string' ? { state: status } : status?.current;
  const [state, words] = LIVE[now?.state ?? ''] ?? (now?.state ? (['idle', `Cloudflare says “${now.state}”.`] as const) : (['idle', 'Nothing is sent to this input at the moment.'] as const));
  const known = now && 'statusEnteredAt' in now ? now : undefined;
  return { state, text: words, since: known?.statusEnteredAt, protocol: known?.ingestProtocol?.toUpperCase() };
}
export const LIVE_NAMES: Record<LiveState, [status: string, label: string]> = { live: ['running', 'Live now'], waiting: ['reconnecting', 'Reconnecting'], trouble: ['failed', 'Could not connect'], idle: ['idle', 'Not live'], off: ['off', 'Switched off'] };

export interface LiveDraft { name: string; record: boolean; days: string; lowLatency: boolean; timeout: string; isPrivate: boolean; origins: string; hideCount: boolean }
export const liveDraft = (i: LiveView): LiveDraft => ({
  name: text(i.meta?.name), record: i.recording?.mode === 'automatic', days: i.deleteRecordingAfterDays ? String(i.deleteRecordingAfterDays) : '', lowLatency: !!i.preferLowLatency, timeout: String(i.recording?.timeoutSeconds ?? 0),
  isPrivate: !!i.recording?.requireSignedURLs, origins: (i.recording?.allowedOrigins ?? []).join('\n'), hideCount: !!i.recording?.hideLiveViewerCount,
});
const whole = (value: string, min: number, max: number) => /^\d+$/.test(value.trim()) && Number(value) >= min && Number(value) <= max;
export function liveProblem(d: LiveDraft): string | null {
  if (d.days.trim() && !whole(d.days, 30, 1096)) return 'Recordings can be deleted after 30 to 1096 days.';
  if (!whole(d.timeout, 0, 86_400)) return 'Enter the waiting time in whole seconds.';
  if (d.lowLatency && !d.record) return 'Low latency only works while streams can be watched and are recorded.';
  return originsProblem(d.origins);
}
/** The whole input with the changes, because Cloudflare replaces it. Null if nothing changed. */
export function liveBody(now: LiveView, d: LiveDraft): Record<string, unknown> | null {
  if (same(d, liveDraft(now))) return null;
  const origins = originsOf(d.origins), days = d.days.trim() ? Number(d.days) : null;
  return {
    meta: { ...now.meta, name: d.name.trim() },
    ...(now.enabled !== undefined && { enabled: now.enabled }),
    ...(now.defaultCreator && { defaultCreator: now.defaultCreator }),
    preferLowLatency: d.lowLatency,
    ...(days !== null || now.deleteRecordingAfterDays ? { deleteRecordingAfterDays: days } : {}),
    recording: { mode: d.record ? 'automatic' : 'off', requireSignedURLs: d.isPrivate, ...(origins.length || now.recording?.allowedOrigins?.length ? { allowedOrigins: origins } : {}), timeoutSeconds: Number(d.timeout), hideLiveViewerCount: d.hideCount },
  };
}

/* ---------- Health ---------- */

export interface Health { count: number; gop?: number; longest?: number; ratio?: number; rate?: number }
/** What stands out about a broadcast, from Cloudflare's guide for live streams. */
export function healthAdvice({ count, gop, longest, ratio, rate }: Health): string[] {
  if (!count) return [];
  return [
    gop && (gop < 1900 || gop > 8000) ? `Your encoder sends a keyframe every ${Number((gop / 1000).toFixed(1))} seconds. Set this interval to 4 seconds, and not to automatic.` : longest && gop && longest > 10_000 ? 'Sometimes more than 10 seconds pass between two keyframes. Set a fixed interval of 4 seconds in your encoder.' : null,
    ratio && ratio > 1 ? 'The upload takes longer than the video lasts, so viewers have to wait. Use a lower bitrate or a faster connection.' : null,
    rate && rate > 14e6 ? 'The bitrate is above 14 Mbit/s. Cloudflare asks for 2 to 14 Mbit/s.' : null,
  ].filter((a): a is string => !!a);
}
const EVENTS: Record<string, string> = {
  ERR_UNSUPPORTED_VIDEO_CODEC: 'Send the video as H.264.', ERR_UNSUPPORTED_AUDIO_CODEC: 'Send the sound as AAC.',
  ERR_STORAGE_QUOTA_EXHAUSTED: 'Your storage for videos is full. Delete older videos or buy more minutes.', ERR_MISSING_SUBSCRIPTION: 'Your account has no active subscription for Stream.',
  ERR_GOP_OUT_OF_RANGE: 'Set the keyframe interval of your encoder to 4 seconds.', ERR_UNHEALTHY: 'Check the settings of your encoder, then stop and start the broadcast.',
  ERR_LIVE_INPUT_LLHLS_INCOMPATIBLE: 'Turn off B-frames in your encoder, or turn off low latency.',
};
export const eventHelp = (code: string) => EVENTS[code];
export const isError = (code: string) => /^ERR_/i.test(code);
