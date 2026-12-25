/** Realtime: what is free, and what RealtimeKit answers. */

/** From Cloudflare's pages about the prices. The first 1,000 GB to clients count for apps and TURN together. */
export const FREE_GB = 1000;
export const GB_PRICE = 0.05;
export type Minutes = Record<'mediaMinutes' | 'audioMinutes' | 'exportMinutes' | 'exportAudioMinutes', number>;
export const KIT: { id: keyof Minutes; label: string; free: number; price: number; note: string }[] = [
  { id: 'mediaMinutes', label: 'Audio and video', free: 10_000, price: 0.002, note: 'Minutes of all people in calls with video' },
  { id: 'audioMinutes', label: 'Only audio', free: 10_000, price: 0.0005, note: 'Minutes of all people in calls without video' },
  { id: 'exportMinutes', label: 'Recorded or streamed', free: 100, price: 0.01, note: 'Minutes that were recorded or sent on' },
  { id: 'exportAudioMinutes', label: 'Recorded, only audio', free: 100, price: 0.003, note: 'Minutes that were recorded without video' },
];

const PARTS: Record<string, string> = { video: 'Video', audio: 'Audio', data: 'Data' };
export const trackName = (type: string) => PARTS[type] ?? (type || 'Unknown');
/** The first day of this month in UTC, as Cloudflare bills it. */
export const monthStart = (now = Date.now()) => `${new Date(now).toISOString().slice(0, 7)}-01T00:00:00Z`;

/* ---------- RealtimeKit ---------- */

/** RealtimeKit answers with `data` and `paging` in place of `result`. */
export interface KitAnswer<T> { data?: T; paging?: { total_count?: number; start_offset?: number; end_offset?: number } }
export interface KitApp { id: string; name?: string; created_at?: string }
export interface KitSession {
  id: string; associated_id?: string; meeting_display_name?: string; status?: string; type?: string; live_participants?: number; max_concurrent_participants?: number; minutes_consumed?: number; started_at?: string; ended_at?: string | null;
}
export interface KitPerson { id: string; display_name?: string | null; joined_at?: string; left_at?: string | null; duration?: number; preset_name?: string }
export interface KitMeeting { id: string; title?: string | null; status?: 'ACTIVE' | 'INACTIVE'; created_at?: string; record_on_start?: boolean }
export interface KitRecording { id: string; output_file_name?: string; status?: string; file_size?: number; recording_duration?: number; started_time?: string; download_url?: string | null; download_url_expiry?: string | null; audio_download_url?: string | null }
export interface KitWebhook { id: string; name?: string; url?: string; events?: string[]; enabled?: boolean }
interface DayStats { day: string; total_session_minutes?: number; total_sessions?: number; total_recording_minutes?: number; total_recordings?: number }
export interface KitDays { session_stats?: { day_stats?: DayStats[]; sessions_count?: number; sessions_minutes_consumed?: number }; recording_stats?: { day_stats?: DayStats[]; recording_count?: number; recording_minutes_consumed?: number } }

export const KIT_PAGE = 25;
/** Whether there is another page. Without a total, a full page means that there may be one. */
export const morePages = ({ data, paging }: KitAnswer<unknown[]>, loaded: number) => (paging?.total_count === undefined ? (data?.length ?? 0) >= KIT_PAGE : loaded < paging.total_count);

const RECORDINGS: Record<string, [status: string, label: string]> = {
  INVOKED: ['pending', 'Starting'], RECORDING: ['running', 'Recording'], UPLOADING: ['pending', 'Being saved'], UPLOADED: ['ready', 'Ready'], ERRORED: ['failed', 'Failed'], PAUSED: ['paused', 'Paused'],
};
export const recordingState = (status = '') => RECORDINGS[status] ?? (['unknown', status || 'Unknown'] as [string, string]);
export const canDownload = (r: KitRecording, now = Date.now()) => !!r.download_url && !(r.download_url_expiry && Date.parse(r.download_url_expiry) < now);

export const KIT_EVENTS: [string, string][] = [
  ['meeting.started', 'A session starts'], ['meeting.ended', 'A session ends'], ['meeting.participantJoined', 'Somebody joins'], ['meeting.participantLeft', 'Somebody leaves'], ['meeting.chatSynced', 'The chat of a session is ready'],
  ['recording.statusUpdate', 'A recording changes'], ['livestreaming.statusUpdate', 'A live stream changes'], ['meeting.transcript', 'A transcript is ready'], ['meeting.summary', 'A summary is ready'],
];
export const eventName = (id: string) => KIT_EVENTS.find(([e]) => e === id)?.[1] ?? id;
export function webhookProblem({ name, url, events }: { name: string; url: string; events: string[] }): string | null {
  if (!name.trim()) return 'Enter a name.';
  if (!/^https?:\/\/[^\s/]+\S*$/i.test(url.trim()) || !URL.canParse(url.trim())) return 'Enter a full address, such as https://example.com/hooks.';
  return events.length ? null : 'Choose at least one event.';
}
/** The last 30 days, today included, as the figures by day want them. */
export function lastDays(days: number, now = Date.now()): string[] {
  return Array.from({ length: days }, (_, i) => new Date(now - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}
export const byDay = (days: string[], rows: DayStats[] | undefined, key: Exclude<keyof DayStats, 'day'>) => { const found = new Map(rows?.map((r) => [r.day.slice(0, 10), r[key] ?? 0])); return days.map((d) => found.get(d) ?? 0); };
/** 95 minutes are "1 h 35 min". */
export function minutes(n?: number | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '\u2013';
  if (n > 0 && n < 1) return 'under 1 min';
  const whole = Math.round(n);
  return whole < 60 ? `${whole} min` : `${Math.floor(whole / 60)} h${whole % 60 ? ` ${whole % 60} min` : ''}`;
}
