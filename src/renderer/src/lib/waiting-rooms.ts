/** Waiting rooms: who waits, the limits, and planned events. */
import type { Row } from './resource';

export interface Room {
  id: string;
  name: string;
  description?: string;
  host: string;
  path?: string;
  additional_routes?: { host?: string; path?: string }[] | null;
  cookie_suffix?: string;
  total_active_users: number;
  new_users_per_minute: number;
  session_duration?: number;
  disable_session_renewal?: boolean;
  queueing_method?: string;
  queue_all?: boolean;
  queueing_status_code?: number;
  json_response_enabled?: boolean;
  default_template_language?: string;
  custom_page_html?: string;
  suspended?: boolean;
  turnstile_mode?: string;
  turnstile_action?: string;
  next_event_start_time?: string | null;
  next_event_prequeue_start_time?: string | null;
  created_on?: string;
  modified_on?: string;
}
export interface RoomStatus { status?: string; event_id?: string; estimated_queued_users?: number; estimated_total_active_users?: number; max_estimated_time_minutes?: number }

const STATES: Record<string, [badge: string, label: string]> = { not_queueing: ['active', 'Nobody waits'], queueing: ['pending', 'Visitors wait'], event_prequeueing: ['pending', 'Waiting for the event'], suspended: ['off', 'Off'] };
export const roomState = (room: Pick<Room, 'suspended' | 'queue_all'>, status?: RoomStatus): [badge: string, label: string] => (room.suspended ? STATES.suspended : room.queue_all ? ['critical', 'Nobody gets in'] : (STATES[status?.status ?? ''] ?? ['active', 'On']));

export const METHODS: [id: string, name: string, about: string][] = [
  ['fifo', 'First come, first served', 'Who came first gets in first.'], ['random', 'By chance', 'Free places go to anybody who waits. Fairer when many people come at the same second.'],
  ['passthrough', 'Everybody gets in', 'Nobody waits, visitors are only counted. Useful before an event, and to learn how many come.'], ['reject', 'Nobody gets in', 'Everybody sees the page. For maintenance, or for a page that opens only during an event.'],
];
export const methodName = (id?: string) => METHODS.find(([m]) => m === (id || 'fifo'))?.[1] ?? id ?? '';

const LANGUAGES = 'en-US es-ES de-DE fr-FR it-IT ja-JP ko-KR pt-BR zh-CN zh-TW nl-NL pl-PL id-ID tr-TR ar-EG ru-RU fa-IR bg-BG hr-HR cs-CZ da-DK fi-FI lt-LT lv-LV ms-MY nb-NO ro-RO el-GR he-IL hi-IN hu-HU sr-BA sk-SK sl-SI sv-SE tl-PH th-TH uk-UA vi-VN'.split(' ');
let names: Intl.DisplayNames | undefined;
export const languageName = (code = 'en-US') => { names ??= new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' }); return names.of(code) ?? code; };
export const languages = (): [string, string][] => LANGUAGES.map((c): [string, string] => [c, languageName(c)]).sort((a, b) => a[1].localeCompare(b[1]));

/* ---------- Limits ---------- */

const LOWEST = 200;
const isWhole = (text: string) => /^\d+$/.test(text.trim());
/** Why Cloudflare would refuse these limits, or null. */
export function limitsProblem(total: string, perMinute: string, session: string): string | null {
  if (!isWhole(total) || Number(total) < LOWEST) return `Visitors at once must be a whole number, at least ${LOWEST}.`;
  if (!isWhole(perMinute) || Number(perMinute) < LOWEST) return `New visitors per minute must be a whole number, at least ${LOWEST}.`;
  if (Number(perMinute) > Number(total)) return 'New visitors per minute cannot be more than visitors at once.';
  return isWhole(session) && Number(session) >= 1 && Number(session) <= 30 ? null : 'The session must be from 1 to 30 minutes.';
}
/** What lower limits do to the people who are here now. */
export function limitsEffect(old: Room, total: number, perMinute: number, status?: RoomStatus): string | null {
  const here = status?.estimated_total_active_users ?? 0;
  if (total < old.total_active_users && here > total) return `About ${here.toLocaleString('en-US')} visitors are on the site now. They can stay, but nobody new gets in before fewer than ${total.toLocaleString('en-US')} are left.`;
  if (total < old.total_active_users || perMinute < old.new_users_per_minute) return 'Visitors have to wait earlier than before.';
  if (status?.status === 'queueing' && (total > old.total_active_users || perMinute > old.new_users_per_minute)) return 'More of the waiting visitors get in within a minute. Check that your server can take them.';
  return null;
}

/** Host and path, one per line. */
export const showRoutes = (routes?: Room['additional_routes']) => (routes ?? []).map((r) => `${r.host ?? ''}${r.path ?? '/'}`).join('\n');
export const readRoutes = (text: string) => text.split('\n').map((l) => l.trim().replace(/^https?:\/\//, '')).filter(Boolean).map((l) => { const at = l.indexOf('/'); return at < 0 ? { host: l, path: '/' } : { host: l.slice(0, at), path: l.slice(at) }; });

/* ---------- Events ---------- */

export interface RoomEvent {
  id: string;
  name: string;
  description?: string;
  event_start_time: string;
  event_end_time: string;
  prequeue_start_time?: string | null;
  shuffle_at_event_start?: boolean;
  suspended?: boolean;
  queueing_method?: string | null;
  total_active_users?: number | null;
  new_users_per_minute?: number | null;
  session_duration?: number | null;
  disable_session_renewal?: boolean | null;
  modified_on?: string;
}
/** What an input for a date and a time shows, in the time zone of this computer. */
const toLocal = (iso?: string | null) => { if (!iso) return ''; const t = Date.parse(iso); return new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const fromLocal = (text: string) => { const t = new Date(text).getTime(); return Number.isNaN(t) ? null : new Date(t).toISOString(); };

export interface EventForm { name: string; note: string; start: string; end: string; before: string; shuffle: boolean; method: string; total: string; perMinute: string; session: string }
export const eventForm = (e?: RoomEvent): EventForm => ({
  name: e?.name ?? '', note: e?.description ?? '', start: toLocal(e?.event_start_time), end: toLocal(e?.event_end_time), before: toLocal(e?.prequeue_start_time), shuffle: !!e?.shuffle_at_event_start,
  method: e?.queueing_method ?? '', total: e?.total_active_users ? String(e.total_active_users) : '', perMinute: e?.new_users_per_minute ? String(e.new_users_per_minute) : '', session: e?.session_duration ? String(e.session_duration) : '',
});
export function eventProblem(f: EventForm, room: Room, others: RoomEvent[], now = Date.now()): string | null {
  if (!/^[\w-]+$/.test(f.name.trim())) return 'Name: use only letters, numbers, hyphens and underscores.';
  const [start, end, before] = [f.start, f.end, f.before].map((t) => (t ? new Date(t).getTime() : NaN));
  if (Number.isNaN(start) || Number.isNaN(end)) return 'Choose when the event starts and ends.';
  if (end - start < 60_000) return 'The event has to end at least one minute after it starts.';
  if (end < now) return 'This time is over already.';
  if (f.before && start - before < 5 * 60_000) return 'Visitors have to be able to line up at least five minutes before the start.';
  const from = f.before ? before : start, hit = others.find((o) => Date.parse(o.prequeue_start_time ?? o.event_start_time) < end && Date.parse(o.event_end_time) > from);
  if (hit) return `This overlaps with the event ${hit.name}. One waiting room can have only one event at a time.`;
  if (!!f.total.trim() !== !!f.perMinute.trim()) return 'Enter both limits, or none of them. Cloudflare changes them only together.';
  return limitsProblem(f.total || String(room.total_active_users), f.perMinute || String(room.new_users_per_minute), f.session || String(room.session_duration ?? 5));
}
/** Empty fields are sent as null, which means that the waiting room's own value counts. The form shows no seconds, so a time that it did not change stays as it was. */
export const eventBody = (f: EventForm, old?: RoomEvent): Row => {
  const time = (text: string, was?: string | null) => (was && text === toLocal(was) ? was : fromLocal(text));
  return {
    name: f.name.trim(), description: f.note.trim(), event_start_time: time(f.start, old?.event_start_time), event_end_time: time(f.end, old?.event_end_time), prequeue_start_time: f.before ? time(f.before, old?.prequeue_start_time) : null, shuffle_at_event_start: !!f.before && f.shuffle,
    queueing_method: f.method || null, total_active_users: f.total.trim() ? Number(f.total) : null, new_users_per_minute: f.perMinute.trim() ? Number(f.perMinute) : null, session_duration: f.session.trim() ? Number(f.session) : null,
  };
};
export const eventState = (e: RoomEvent, now = Date.now()): [badge: string, label: string] => {
  if (Date.parse(e.event_end_time) < now) return ['off', 'Over'];
  if (e.suspended) return ['off', 'Off'];
  if (Date.parse(e.event_start_time) <= now) return ['active', 'Running'];
  return e.prequeue_start_time && Date.parse(e.prequeue_start_time) <= now ? ['pending', 'Lining up'] : ['pending', 'Planned'];
};
