// Stream, Images and Realtime: single videos, live inputs and pictures, RealtimeKit, and their figures. Names and numbers are made up.
// A test can set db.refuseMedia to an expression for paths, or for the text of GraphQL queries, that the token may not use.
import { crc32, deflateSync } from 'node:zlib';
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const DAY = 86_400_000;
const { 'stream/videos': VIDEOS, 'stream/live': INPUTS, 'images/images': PICTURES, 'realtime/realtime': APPS, 'realtime/turn': KEYS, 'realtime/kit': KITS } = SEEDS;
const HOST = 'https://customer-acme.stream.example.com', IMAGES = 'https://imagedelivery.example.com/acme';

/* ---------- Pictures ---------- */

const chunk = (type, data) => { const head = Buffer.from([0, 0, 0, 0, ...Buffer.from(type)]), end = Buffer.alloc(4); head.writeUInt32BE(data.length); end.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, end]); };
/** A landscape as PNG, another one for each name. */
export function landscape(name, width = 640, height = 360) {
  const of = (what) => chance(`${name} ${what}`), hue = of('hue') * 360, sun = [0.2 + of('x') * 0.6, 0.2 + of('y') * 0.3], rows = [];
  const colour = (h, s, l) => [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); });
  // Where each hill begins in each column, so that a picture is drawn quickly.
  const hills = [0, 1, 2].map((i) => { const move = of(`hill ${i}`) * 7; return { colour: colour((hue + 60 + i * 12) % 360, 0.38, 0.5 - i * 0.13), top: Array.from({ length: width }, (_, x) => 0.45 + i * 0.16 + 0.09 * Math.sin((x / width) * (5 + i * 2.4) + move) + 0.03 * Math.sin((x / width) * 23 + i)) }; });
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3), v = y / height, sky = colour((hue + 190) % 360, 0.55, 0.62 + v * 0.35);
    for (let x = 0; x < width; x++) row.set(hills.findLast((h) => v > h.top[x])?.colour ?? (Math.hypot(x / width - sun[0], (v - sun[1]) * (height / width)) < 0.05 ? [255, 244, 214] : sky), 1 + x * 3);
    rows.push(row);
  }
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width); size.writeUInt32BE(height, 4); size.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', size), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------- State ---------- */

const plays = (uid) => ({ hls: `${HOST}/${uid}/manifest/video.m3u8`, dash: `${HOST}/${uid}/manifest/video.mpd` });
function setup(db, hex, daysAgo) {
  if (db.media) return db.media;
  for (const [at, rows] of [['stream', VIDEOS], ['stream/live_inputs', INPUTS], ['images/v1', PICTURES], ['realtime/sfu_apps', APPS], ['realtime/turn_keys', KEYS], ['realtime/kit/apps', KITS]]) if (!db.products.has(at)) db.products.set(at, structuredClone(rows));
  const videos = db.products.get('stream'), inputs = db.products.get('stream/live_inputs'), pictures = db.products.get('images/v1');
  // Enough for a second page.
  videos.push(...Array.from({ length: 72 }, (_, i) => { const uid = hex(`old video ${i}`); return { uid, meta: { name: `Lesson ${72 - i}, ${['colours', 'light', 'sound', 'editing'][i % 4]}` }, status: { state: 'ready', pctComplete: '100.000000' }, readyToStream: true, duration: 300 + i * 11, size: 40_000_000 + i * 700_000, created: daysAgo(520 + i * 3), modified: daysAgo(520 + i * 3), uploaded: daysAgo(520 + i * 3), requireSignedURLs: false, allowedOrigins: [], preview: `${HOST}/${uid}/watch`, thumbnail: `${HOST}/${uid}/thumbnails/thumbnail.jpg`, playback: plays(uid), input: { width: 1280, height: 720 } }; }));
  pictures.push(...Array.from({ length: 130 }, (_, i) => { const id = `catalogue/item-${String(130 - i).padStart(3, '0')}`; return { id, filename: `item-${String(130 - i).padStart(3, '0')}.png`, uploaded: daysAgo(420 + i), requireSignedURLs: false, meta: {}, variants: ['public', 'thumbnail'].map((v) => `${IMAGES}/${id}/${v}`) }; }));
  const [first, private_] = videos;
  const keysOf = (uid, turn = 0) => ({
    rtmps: { url: 'rtmps://live.example.com:443/live/', streamKey: `made-up-stream-key-${turn}-${uid}` }, srt: { url: 'srt://live.example.com:778', streamId: uid, passphrase: `made-up-passphrase-${turn}-${uid}` }, webRTC: { url: `${HOST}/made-up-whip-key-${turn}-${uid}/webRTC/publish` },
    rtmpsPlayback: { url: 'rtmps://live.example.com:443/live/', streamKey: `made-up-play-key-${turn}-${uid}` }, srtPlayback: { url: 'srt://live.example.com:778', streamId: `play${uid}`, passphrase: `made-up-play-passphrase-${turn}-${uid}` }, webRTCPlayback: { url: `${HOST}/${uid}/webRTC/play` },
  });
  return (db.media = {
    videos, inputs, pictures, keysOf, turns: {}, status: { [inputs[0].uid]: 'connected', [inputs[1].uid]: 'client_disconnect', [inputs[3].uid]: 'failed_to_connect' },
    captions: { [first.uid]: [{ language: 'en', label: 'English', generated: true, status: 'ready' }, { language: 'de', label: 'Deutsch', generated: false, status: 'ready' }], [private_.uid]: [{ language: 'en', label: 'English', generated: true, status: 'inprogress' }] },
    downloads: { [first.uid]: { default: { status: 'ready', percentComplete: 100, url: `${HOST}/${first.uid}/downloads/default.mp4` } } },
    hook: { notificationUrl: 'https://hooks.example.com/stream', modified: daysAgo(61), secret: 'made-up-webhook-secret' }, signing: [{ id: hex('signing 1'), created: daysAgo(210) }],
    config: { flexible_variants: true, preserve_content_credentials: false }, keys: [{ name: 'default', value: 'made-up-images-key-default' }, { name: 'website', value: 'made-up-images-key-website' }],
    transforms: Object.fromEntries(db.zones.map((z, i) => [z.id, [{ transformations: 'on', allowed_origins: `${z.name},*.${z.name},images.example.net/shop`, c2pa: 'off' }, { transformations: 'off', allowed_origins: '', c2pa: 'off' }, { transformations: 'open', allowed_origins: '*', c2pa: 'on' }][i] ?? { transformations: 'off', allowed_origins: '', c2pa: 'off' }])),
    hooks: [{ id: 'hook-1', name: 'Attendance', url: 'https://school.example.com/hooks/realtime', events: ['meeting.started', 'meeting.ended', 'meeting.participantJoined', 'meeting.participantLeft'], enabled: true, created_at: daysAgo(40), updated_at: daysAgo(12) }, { id: 'hook-2', name: 'Recordings to the archive', url: 'https://archive.example.net/in', events: ['recording.statusUpdate'], enabled: false, created_at: daysAgo(30), updated_at: daysAgo(30) }],
    meetings: ['Physics, year 9', 'Parents evening', 'Staff room', '', 'Music lesson with the choir from the other school'].map((title, i) => ({ id: `meeting-${i + 1}-${hex(`meeting ${i}`).slice(0, 12)}`, title, status: i === 1 ? 'INACTIVE' : 'ACTIVE', created_at: daysAgo(3 + i * 21), record_on_start: i % 2 === 0 })),
  });
}
const TITLES = ['Physics, year 9', 'Staff room', 'Music lesson with the choir from the other school', 'Parents evening', 'Chemistry club'];

export default async function ({ is, A, Z, path, q, body, raw, headers, method, db, ok, fail, bytes, send, hex, daysAgo }) {
  if (db.refuseMedia?.test(path === '/graphql' ? body.query : path)) return path === '/graphql' ? send(200, { data: null, errors: [{ message: 'not authorized for that account' }] }) : fail(403, 10000, 'Authentication error'), true;
  if (!/\/(stream|images|realtime|settings\/transformations)/.test(path)) return false;
  const s = setup(db, hex, daysAgo), yes = (...args) => (ok(...args), true), no = (...args) => (fail(...args), true), now = () => new Date().toISOString();
  let m;

  /* ---------- Videos ---------- */
  if (is(`GET ${A}/stream`)) {
    const words = q.get('search')?.toLowerCase(), id = q.get('id')?.split(','), before = Date.parse(q.get('before') ?? '') || Infinity;
    const found = s.videos.filter((v) => (!words || String(v.meta?.name ?? '').toLowerCase().includes(words)) && (!id || id.includes(v.uid)) && (!q.get('status') || v.status.state === q.get('status')) && (!q.get('live_input_id') || v.liveInput === q.get('live_input_id'))).sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
    const result = found.filter((v) => Date.parse(v.created) < before).slice(0, Number(q.get('limit') ?? 1000));
    return send(200, { success: true, errors: [], messages: [], result, ...(q.get('include_counts') && { total: String(found.length), range: String(result.length) }) }), true;
  }
  if (is(`POST ${A}/stream/copy`)) { const uid = hex(`copy ${Date.now()}`), { url: _url, watermark: _mark, ...rest } = body, row = { uid, meta: {}, ...rest, status: { state: 'downloading' }, readyToStream: false, duration: -1, size: 0, created: now(), modified: now(), uploaded: now(), preview: `${HOST}/${uid}/watch`, thumbnail: `${HOST}/${uid}/thumbnails/thumbnail.jpg`, playback: plays(uid) }; s.videos.unshift(row); return yes(row); }
  if (is(`POST ${A}/stream/clip`)) {
    const from = s.videos.find((v) => v.uid === body.clippedFromVideoUID), uid = hex(`clip ${Date.now()}`);
    if (!from) return no(404, 10003, 'Not Found');
    const row = { uid, meta: body.meta ?? {}, creator: body.creator, status: { state: 'queued' }, readyToStream: false, duration: -1, size: 0, created: now(), modified: now(), uploaded: now(), requireSignedURLs: !!body.requireSignedURLs, allowedOrigins: body.allowedOrigins ?? [], clippedFrom: from.uid, preview: `${HOST}/${uid}/watch`, thumbnail: `${HOST}/${uid}/thumbnails/thumbnail.jpg`, playback: plays(uid) };
    s.videos.unshift(row);
    return yes(row);
  }
  if (is(`GET ${A}/stream/keys`)) return yes(s.signing);
  if (is(`POST ${A}/stream/keys`)) { const id = hex(`signing ${Date.now()}`); s.signing.push({ id, created: now() }); return yes({ id, created: now(), pem: Buffer.from('made-up private key as PEM').toString('base64'), jwk: Buffer.from('made-up private key as JWK').toString('base64') }); }
  if ((m = is(`DELETE ${A}/stream/keys/(\\w+)`))) { s.signing = s.signing.filter((k) => k.id !== m[2]); return yes('Key deleted'); }
  if (is(`GET ${A}/stream/webhook`)) return s.hook ? yes(s.hook) : no(404, 10003, 'Not Found');
  if (is(`PUT ${A}/stream/webhook`)) return yes((s.hook = { notificationUrl: body.notificationUrl, modified: now(), secret: s.hook?.secret ?? 'made-up-webhook-secret' }));
  if (is(`DELETE ${A}/stream/webhook`)) { s.hook = null; return yes(null); }
  if ((m = is(`(GET|POST|DELETE) ${A}/stream/(\\w{32})(/.*)?`))) {
    const at = s.videos.findIndex((v) => v.uid === m[3]), video = s.videos[at], rest = (m[4] ?? '').slice(1).split('/');
    if (!video) return no(404, 10003, 'Not Found: The requested video could not be found.');
    if (!rest[0]) {
      if (method === 'DELETE') { s.videos.splice(at, 1); return yes(null); }
      if (method === 'POST') { if (body.scheduledDeletion && Date.parse(body.scheduledDeletion) < Date.parse(video.uploaded) + 30 * DAY - 1000) return no(400, 10005, 'Bad Request: scheduledDeletion must be at least 30 days from upload time.'); Object.assign(video, body, { modified: now() }); }
      return yes(video);
    }
    if (rest[0] === 'token') return yes({ token: `made-up-token-${method.toLowerCase()}-${body?.exp}` });
    if (rest[0] === 'captions') {
      const list = (s.captions[video.uid] ??= []), [, language, what] = rest, found = list.find((c) => c.language === language);
      if (!language) return yes(list);
      if (what === 'vtt') return bytes('WEBVTT\n\n00:00.000 --> 00:03.000\nWelcome to the tour.\n', 'text/vtt'), true;
      if (what === 'generate') { if (found || list.some((c) => c.generated)) return no(409, 10004, 'Conflict: This video has a generated caption already.'); const made = { language, label: language, generated: true, status: 'inprogress' }; list.push(made); return yes(made); }
      if (method === 'DELETE') { s.captions[video.uid] = list.filter((c) => c !== found); return yes(''); }
    }
    if (rest[0] === 'downloads') {
      const files = (s.downloads[video.uid] ??= {}), kind = rest[1];
      if (kind && method === 'DELETE') { delete files[kind]; return yes('ok'); }
      if (kind) return yes((files[kind] = { status: 'inprogress', percentComplete: 12, url: `${HOST}/${video.uid}/downloads/${kind}.${kind === 'audio' ? 'm4a' : 'mp4'}` }));
      return yes(files);
    }
    return no(404, 10003, 'Not Found');
  }
  if ((m = is(`PUT ${A}/stream/(\\w{32})/captions/([\\w-]+)`))) {
    const file = (await new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData()).get('file');
    if (!(await file.text()).startsWith('WEBVTT')) return no(400, 10005, 'Bad Request: The file is no valid WebVTT.');
    const list = (s.captions[m[2]] ??= []).filter((c) => c.language !== m[3]), made = { language: m[3], label: m[3], generated: false, status: 'ready' };
    s.captions[m[2]] = [...list, made];
    return yes(made);
  }

  /* ---------- Live inputs ---------- */
  if (is(`GET ${A}/stream/live_inputs`)) return yes({ liveInputs: s.inputs.map((i) => ({ enabled: true, ...i })), range: s.inputs.length, total: s.inputs.length });
  if (is(`POST ${A}/stream/live_inputs`)) { const uid = hex(`input ${Date.now()}`), row = { uid, created: now(), modified: now(), enabled: true, deleteRecordingAfterDays: null, ...body, recording: { requireSignedURLs: false, allowedOrigins: null, timeoutSeconds: 0, ...body.recording } }; s.inputs.unshift(row); return yes({ ...row, ...s.keysOf(uid) }); }
  if ((m = is(`(GET|PUT|POST) ${A}/stream/live_inputs/(\\w{32})(?:/(enable|disable|rotate_keys))?`))) {
    const row = s.inputs.find((i) => i.uid === m[3]);
    if (!row) return no(404, 10003, 'Not Found');
    if (method === 'PUT') {
      if (body.preferLowLatency && body.recording?.mode !== 'automatic') return no(400, 10005, 'Bad Request: preferLowLatency needs the recording mode automatic.');
      // PUT replaces the settings, so what is missing goes back to its default.
      Object.assign(row, { enabled: true, preferLowLatency: false, deleteRecordingAfterDays: null, defaultCreator: null, meta: {}, recording: { mode: 'off', requireSignedURLs: false, allowedOrigins: null, timeoutSeconds: 0, hideLiveViewerCount: false } }, body, { modified: now() });
    }
    if (m[4] === 'enable' || m[4] === 'disable') { row.enabled = m[4] === 'enable'; if (!row.enabled) delete s.status[row.uid]; }
    if (m[4] === 'rotate_keys') { s.turns[row.uid] = (s.turns[row.uid] ?? 0) + 1; row.keysRotatedAt = now(); if (s.status[row.uid] === 'connected') s.status[row.uid] = 'client_disconnect'; }
    const state = s.status[row.uid];
    return yes({ enabled: true, ...row, status: state ? { current: { state, reason: state, ingestProtocol: 'rtmps', statusEnteredAt: daysAgo(state === 'connected' ? 0.05 : 1.2) } } : null, playback: plays(row.uid), ...s.keysOf(row.uid, s.turns[row.uid]) });
  }

  /* ---------- Images ---------- */
  if (is(`GET ${A}/images/v2`)) {
    const sorted = [...s.pictures].sort((a, b) => (Date.parse(b.uploaded) - Date.parse(a.uploaded)) * (q.get('sort_order') === 'asc' ? -1 : 1)), per = Number(q.get('per_page') ?? 1000), from = Number(q.get('continuation_token') ?? 0);
    return yes({ images: sorted.slice(from, from + per), continuation_token: from + per < sorted.length ? String(from + per) : null });
  }
  if (is(`POST ${A}/images/v1`)) {
    const form = await new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData(), file = form.get('file'), id = form.get('id') || hex(`picture ${Date.now()} ${s.pictures.length}`), requireSignedURLs = form.get('requireSignedURLs') === 'true';
    if (requireSignedURLs && form.get('id')) return no(400, 5400, 'Private images cannot have a custom ID.');
    const row = { id, filename: file?.name ?? form.get('url')?.split('/').at(-1) ?? '', uploaded: now(), requireSignedURLs, meta: {}, variants: ['public', 'thumbnail'].map((v) => `${IMAGES}/${id}/${v}`) };
    s.pictures.unshift(row);
    return yes(row);
  }
  if ((m = is(`(GET|PATCH) ${A}/images/v1/config`))) { if (m[1] === 'PATCH') Object.assign(s.config, body); return yes(s.config); }
  if (is(`GET ${A}/images/v1/keys`)) return yes({ keys: s.keys });
  if ((m = is(`(PUT|DELETE) ${A}/images/v1/keys/([\\w-]+)`))) { s.keys = s.keys.filter((k) => k.name !== m[3]); if (m[1] === 'PUT' || !s.keys.length) s.keys.push({ name: m[1] === 'PUT' ? m[3] : 'default', value: `made-up-images-key-${m[3]}-${s.keys.length}` }); return yes({ keys: s.keys }); }
  if ((m = is(`(GET|PATCH|DELETE) ${A}/images/v1/(?!variants|stats)([^/]+)(/blob)?`))) {
    const id = decodeURIComponent(m[3]), at = s.pictures.findIndex((p) => p.id === id), picture = s.pictures[at];
    if (!picture) return no(404, 5404, 'Image not found');
    if (m[4]) return picture.filename.endsWith('.svg') ? bytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><rect width="120" height="80" fill="#dfe7c8"/><circle cx="46" cy="40" r="22" fill="#6b8a1e"/><circle cx="74" cy="40" r="22" fill="#7c5fd0" opacity=".8"/></svg>', 'image/svg+xml') : bytes(landscape(id), 'image/png'), true;
    if (method === 'DELETE') { s.pictures.splice(at, 1); return yes({}); }
    if (method === 'PATCH') {
      const { metadata, ...rest } = body;
      if (rest.requireSignedURLs !== undefined && rest.requireSignedURLs !== picture.requireSignedURLs) { picture.id = hex(`new id ${id} ${Date.now()}`); picture.variants = picture.variants.map((v) => `${IMAGES}/${picture.id}/${v.split('/').at(-1)}`); }
      Object.assign(picture, rest, metadata && { meta: metadata });
    }
    return yes(picture);
  }
  if (is(`GET ${A}/settings/transformations`)) return yes(db.zones.map((z, i) => ({ cf_zone_tag: z.id, id: 'image_resizing', editable: true, modified_on: i < 3 ? daysAgo(20 + i * 60) : null, value: s.transforms[z.id].transformations })));
  if ((m = is(`(GET|PATCH) ${Z}/settings/transformations_config`))) { const value = s.transforms[m[2]]; if (m[1] === 'PATCH') { Object.assign(value, body.value); if (value.transformations === 'open') value.allowed_origins = '*'; } return yes({ id: 'transformations_config', editable: true, modified_on: daysAgo(3), value }); }

  /* ---------- Realtime ---------- */
  if ((m = is(`POST ${A}/realtime/sfu_apps/(\\w+)/secrets/rotate`))) return yes({ id: m[2], secret: `made-up-app-secret-${'0'.repeat(12)}` });
  if ((m = is(`GET ${A}/realtime/(sfu_apps|turn_keys)/(\\w+)`))) { const row = db.products.get(`realtime/${m[2]}`).find((r) => r.uid === m[3]); return row ? yes(row) : no(404, 7003, 'Not found'); }
  const kits = db.products.get('realtime/kit/apps'), whole = (data, paging) => (send(200, { success: true, data, ...(paging && { paging }) }), true);
  const page = (list) => { const per = Number(q.get('per_page') ?? 25), from = (Number(q.get('page_no') ?? 1) - 1) * per; return [list.slice(from, from + per), { total_count: list.length, start_offset: from + 1, end_offset: Math.min(list.length, from + per) }]; };
  if (is(`GET ${A}/realtime/kit/apps`)) return whole(...page(kits));
  if (is(`POST ${A}/realtime/kit/apps`)) { const app = { id: hex(`kit ${Date.now()}`), name: body.name, created_at: now() }; kits.unshift(app); return whole({ app }); }
  if ((m = is(`(GET|PATCH) ${A}/realtime/kit/apps/([\\w-]+)`))) { const app = kits.find((k) => k.id === m[3]); if (!app) return no(404, 404, 'App not found'); if (m[1] === 'PATCH') app.name = body.name.trim(); return whole(app); }
  if ((m = is(`(GET|POST|PATCH|DELETE) ${A}/realtime/kit/([\\w-]+)/(.+)`))) {
    const what = m[4], busy = m[3] === kits.at(-1)?.id ? 0 : 1, words = q.get('search')?.toLowerCase(), has = (...texts) => !words || texts.join('\n').toLowerCase().includes(words);
    if (what === 'analytics/daywise') {
      const days = Array.from({ length: Math.round((Date.parse(q.get('end_date')) - Date.parse(q.get('start_date'))) / DAY) + 1 }, (_, i) => new Date(Date.parse(q.get('start_date')) + i * DAY)).filter((d) => busy && d.getUTCDay() % 6).map((d) => ({ day: d.toISOString().slice(0, 10), n: Math.round(6 + 14 * chance(d.getTime())) }));
      const add = (list, key) => list.reduce((n, d) => n + d[key], 0), sessions = days.map(({ day, n }) => ({ day, total_sessions: n, total_session_minutes: n * 61 })), recordings = days.map(({ day, n }) => ({ day, total_recordings: Math.round(n / 5), total_recording_minutes: Math.round(n / 5) * 42 }));
      return whole({ session_stats: { day_stats: sessions, sessions_count: add(sessions, 'total_sessions'), sessions_minutes_consumed: add(sessions, 'total_session_minutes') }, recording_stats: { day_stats: recordings, recording_count: add(recordings, 'total_recordings'), recording_minutes_consumed: add(recordings, 'total_recording_minutes') } });
    }
    if (what === 'sessions') {
      const list = Array.from({ length: busy * 61 }, (_, i) => ({ id: `session-${i}-${hex(`session ${i}`).slice(0, 12)}`, associated_id: s.meetings[i % 5].id, meeting_display_name: TITLES[i % 5], status: i < 2 ? 'LIVE' : 'ENDED', type: 'meeting', live_participants: i < 2 ? 4 + i * 9 : 0, max_concurrent_participants: i < 2 ? 5 + i * 9 : 3 + (i * 7) % 24, minutes_consumed: 42 + (i * 97) % 900, started_at: daysAgo(i * 0.4 + 0.02), ended_at: i < 2 ? null : daysAgo(i * 0.4 - 0.01), created_at: daysAgo(i * 0.4 + 0.02), updated_at: daysAgo(i * 0.4) }));
      const [sessions, paging] = page(list.filter((x) => has(x.meeting_display_name, x.id) && (!q.get('status') || x.status === q.get('status'))));
      return whole({ sessions }, paging);
    }
    if ((m = /^sessions\/session-(\d+)-\w+\/participants$/.exec(what))) { const at = m[1] * 0.4; return whole({ participants: ['Ann Example', 'Ben Example', '', 'Classroom screen'].map((display_name, i) => ({ id: `peer-${i}`, display_name, preset_name: i ? 'group_call_participant' : 'group_call_host', joined_at: daysAgo(at + 0.018 - i * 0.002), left_at: at ? daysAgo(at) : null, duration: 26 - i * 2.9 })) }); }
    if (what === 'meetings' && method === 'GET') return whole(...page(busy ? s.meetings.filter((x) => has(x.title, x.id) && (!q.get('status') || x.status === q.get('status'))) : []));
    if (what === 'meetings') { const made = { id: `meeting-${Date.now()}`, status: 'ACTIVE', created_at: now(), record_on_start: false, ...body }; s.meetings.unshift(made); return whole(made); }
    if ((m = /^meetings\/([\w-]+)$/.exec(what))) { const meeting = s.meetings.find((x) => x.id === m[1]); Object.assign(meeting, body); return whole(meeting); }
    if (what === 'recordings') return whole(...page(Array.from({ length: busy * 9 }, (_, i) => ({ id: `recording-${i}`, output_file_name: `${TITLES[i % 5].toLowerCase().replace(/\W+/g, '-')}_${daysAgo(i * 2).slice(0, 10)}.mp4`, status: ['RECORDING', 'UPLOADED', 'UPLOADED', 'ERRORED'][i] ?? 'UPLOADED', file_size: i ? 80_000_000 + i * 9_100_000 : null, recording_duration: i ? 1800 + i * 640 : null, invoked_time: daysAgo(i * 2), started_time: daysAgo(i * 2), stopped_time: i ? daysAgo(i * 2 - 0.04) : null, session_id: null, download_url: i === 1 || i > 3 ? `https://files.example.com/recording-${i}.mp4?signature=made-up` : null, download_url_expiry: i === 1 || i > 3 ? daysAgo(i > 5 ? 1 : -5) : null, audio_download_url: null })).filter((r) => has(r.output_file_name))));
    if (what === 'webhooks' && method === 'GET') return whole(busy ? s.hooks : []);
    if (what === 'webhooks') { const made = { id: `hook-${Date.now()}`, enabled: true, created_at: now(), updated_at: now(), ...body }; s.hooks.push(made); return whole(made); }
    if ((m = /^webhooks\/([\w-]+)$/.exec(what))) { const hook = s.hooks.find((x) => x.id === m[1]); if (method === 'DELETE') s.hooks = s.hooks.filter((x) => x !== hook); else Object.assign(hook, body); return whole(hook); }
  }
  return false;
}

/* ---------- Figures ---------- */

const some = (n) => Math.max(0, Math.round(n));
/** One fact for each hour and kind, as `[belongs to, how often in a busy hour, its values]`. */
const over = (kinds, made = hours()) => made.flatMap(({ t, busy }, i) => kinds.flatMap(([d, often, values]) => { const n = some(often * busy * (0.85 + 0.3 * chance(`${i}${JSON.stringify(d)}`))); return n ? [{ t, n, d, v: values?.(n, i) ?? {} }] : []; }));
const once = (make) => { let kept, at = 0; return () => { if (Date.now() - at > 60_000) { kept = make(); at = Date.now(); } return kept; }; };
const COUNTRIES = [['LK', 'LKA', 0.38], ['DE', 'DEU', 0.27], ['US', 'USA', 0.2], ['IN', 'IND', 0.15]];
const uid = (list, n) => list[n].uid, idOf = (n) => PICTURES[n].id;
const WATCHED = [[uid(VIDEOS, 0), 92, 'tour-team'], [uid(VIDEOS, 1), 210, 'events'], [uid(VIDEOS, 6), 37, 'support'], [uid(INPUTS, 0), 58, '']];
/** The last three hours of the broadcast on the main stage, minute by minute. The keyframe interval drifts away once. */
const sent = () => Array.from({ length: 180 }, (_, i) => ({ t: Date.now() - (i + 1) * 60_000, n: 15, d: { inputId: uid(INPUTS, 0) }, v: { gopDuration: i > 60 && i < 75 ? 9600 : 4000 + 60 * Math.sin(i), gopByteSize: some(2_900_000 * (0.85 + 0.3 * chance(`gop${i}`))), uploadDurationRatio: 0.32 + 0.2 * chance(`up${i}`) + (i > 60 && i < 75 ? 0.5 : 0), gopUploadTime: 1300 } }));
const EVENTS = [['ERR_GOP_OUT_OF_RANGE', 'The keyframe interval is out of range.', 66], ['connected', 'Live input connected', 175], ['client_disconnect', 'The client disconnected', 1700], ['connected', 'Live input connected', 1790]];
const asks = (picture, variant, often, status = 200, more = {}) => COUNTRIES.map(([clientCountryName, , part]) => [{ imageId: idOf(picture), variant, isFlexibleVariant: /=/.test(variant) ? 1 : 0, isSigned: 0, httpStatus: status, cacheStatus: 'hit', contentType: status === 200 ? 'image/avif' : '', clientCountryName, clientRefererHost: 'shop.example.com', userAgentBrowser: 'Chrome', ...more }, often * part, () => ({ subrequestDurationMs: 34 })]);
const FACTS = {
  streamMinutesViewedAdaptiveGroups: once(() => over(WATCHED.flatMap(([videoId, often, creatorId], i) => COUNTRIES.map(([clientCountryName, , part]) => [{ videoId, creatorId, clientCountryName, mediaType: 'playback' }, often * part, (n) => ({ minutesViewed: n * (i ? 3.1 : 1.4) })]).concat(i ? [] : [[{ videoId, creatorId, clientCountryName: 'DE', mediaType: 'downloads' }, 2, (n) => ({ minutesViewed: n * 1.6 })]])))),
  streamCMCDAdaptiveGroups: once(() => over(WATCHED.flatMap(([videoId, often], i) => [['1920x1080', 0.5], ['1280x720', 0.36], ['640x360', 0.14]].map(([resolution, part]) => [{ ...(i === 3 ? { inputId: videoId, videoId: '' } : { videoId, inputId: '' }), resolution, country: 'LKA', streamType: i === 3 ? 'l' : 'v' }, often * part * 0.4, (n, hour) => ({ viewers: n, bufferStarvationDuration: 60 + 90 * chance(`wait${hour}`), initialBufferStarvationDuration: 410 + 120 * chance(hour), millisecondsViewed: n * 90_000, encodedBitrateKbps: 3100 })])))),
  liveInputEventsAdaptiveGroups: once(sent),
  liveInputEventsAdaptive: () => EVENTS.map(([eventCode, eventDescription, minutes]) => ({ t: Date.now() - minutes * 60_000, n: 1, v: {}, d: { inputId: uid(INPUTS, 0), eventCode, eventDescription, coloCode: 'CMB' } })),
  imagesHostedRequestsAdaptiveGroups: once(() => over([...asks(1, 'hero', 920), ...asks(0, 'public', 410), ...asks(0, 'thumbnail', 260, 304), ...asks(2, 'public', 700, 200, { contentType: 'image/svg+xml', clientRefererHost: 'www.example.com', userAgentBrowser: 'Safari' }), ...asks(6, 'w=400', 120, 200, { clientRefererHost: '', userAgentBrowser: 'Firefox' }), ...asks(3, 'public', 14, 403, { clientRefererHost: '' }), ...asks(4, 'large', 9, 404)])),
  imagesUniqueTransformationsAccumulatedSinceStartOfMonth: () => { const today = new Date().getUTCDate(); return Array.from({ length: today }, (_, i) => ({ t: Date.now() - (today - 1 - i) * DAY, n: 1, v: {}, d: { transformations: 130 * (i + 1) + (i > 8 ? 300 : 0) } })); },
  callsUsageAdaptiveGroups: once(() => over(APPS.slice(0, 3).flatMap((app, a) => [['video', 60, 9_100_000], ['audio', 60, 900_000], ['data', 20, 60_000]].map(([trackType, often, size]) => [{ appId: app.uid, trackType, sessionId: `connection-${a}-${trackType}` }, often / (a + 1), (n) => ({ egressBytes: n * size * 3, ingressBytes: n * size })])))),
  callsTurnUsageAdaptiveGroups: once(() => over(KEYS.slice(0, 2).flatMap((key, k) => [['Colombo', 'LK', 0.6], ['Frankfurt', 'DE', 0.4]].map(([datacenterCity, datacenterCountry, part], i) => [{ keyId: key.uid, datacenterCity, datacenterCountry, username: `made-up-user-${i + 1}`, customIdentifier: i ? '' : 'classroom-12' }, (40 * part) / (k + 1), (n) => ({ egressBytes: n * 11_000_000, ingressBytes: n * 10_400_000, concurrentConnectionsFiveMinutes: n, concurrentConnectionsHour: n })])))),
  realtimeKitUsageAdaptiveGroups: once(() => over(KITS.slice(0, 2).map((app, i) => [{ appId: app.id }, 30 / (i + 1), (n) => ({ mediaMinutes: n * 1.3, audioMinutes: n * 0.3, exportMinutes: n * 0.012, exportAudioMinutes: 0 })]))),
};
/** Transformations belong to domains, whose IDs only the server knows. */
const transformed = ([first, , third]) => ({
  imagesTransformationsAdaptiveGroups: once(() => over([[first, 'cdn.example.com', 'url', '', 'width=800,format=auto', 46], [first, 'images.example.net', 'url', '', 'width=400,quality=80', 28], [third, 'photos.example.org', 'url', '', 'width=1600,fit=cover', 9], ['0'.repeat(32), '', 'binding', 'image-resizer', 'width=320,height=320', 17], [first, 'cdn.example.com', 'worker_fetch', '', 'width=96', 6]].map(([zoneTag, originHost, requestSource, scriptName, transformation, often]) => [{ zoneTag, originHost, requestSource, scriptName, transformation, isBindingRequest: scriptName ? 1 : 0 }, often, (n) => ({ requests: n, billableEventCount: some(n * 0.04) })]))),
});
let ofZones;
export function graphql(query, variables, db) {
  if (/query ZonePictures/.test(query)) return { viewer: { zones: [{ sizes: variables.zone === db.zones[0].id ? [{ sum: { requests: 18_420, originalBytes: 41_000_000_000, resizedBytes: 1_900_000_000 }, dimensions: { resizeError: '' } }, { sum: { requests: 62, originalBytes: 0, resizedBytes: 0 }, dimensions: { resizeError: 'ERROR 9404: could not fetch the image' } }] : [] }] } };
  ofZones ??= transformed(db.zones.map((z) => z.id));
  return answer(query, variables, { ...FACTS, ...ofZones }, variables.account === db.accounts[0].id);
}
