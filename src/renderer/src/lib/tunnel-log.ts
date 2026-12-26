/** The live log of cloudflared: what its lines say, and what a person can do about them. */
import type { TunnelLine, TunnelWatch } from '../../../shared/types';

export type Level = TunnelWatch['level'];
export type Kind = NonNullable<TunnelWatch['events']>[number];
export const LEVELS: [Level, string][] = [['info', 'Information'], ['warn', 'Warnings and errors'], ['error', 'Only errors'], ['debug', 'Everything']];
export const KINDS: [Kind, string][] = [['cloudflared', 'Connection'], ['http', 'Web'], ['tcp', 'TCP'], ['udp', 'UDP']];

export interface LogEntry {
  id: number;
  time: number;
  level: string;
  kind: string;
  text: string;
  /** What went wrong, which cloudflared writes beside its message. */
  problem?: string;
  /** The computer that it comes from, if there are several. */
  from?: string;
  fields: [name: string, value: string][];
  line: TunnelLine;
}

/** So many lines stay on screen. */
export const MOST = 1000;

const inText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

export function toEntry(line: TunnelLine, id: number, from?: string, now = Date.now()): LogEntry {
  const { error, ...fields } = line.fields ?? {};
  return {
    id, from, line,
    time: Date.parse(line.time ?? '') || now,
    // cloudflared leaves out what is zero in its own counting: the level debug, and its own events.
    level: line.level || 'debug',
    kind: line.event || 'cloudflared',
    text: line.message || '',
    problem: error === undefined || error === null || error === '' ? undefined : inText(error),
    fields: Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([name, v]) => [name, inText(v)]),
  };
}

export const addEntries = (list: LogEntry[], more: LogEntry[]) => [...more.toReversed(), ...list].slice(0, MOST);
export const isBad = (e: LogEntry) => e.level === 'error' || e.level === 'fatal' || e.level === 'panic';
export const kindName = (kind: string) => KINDS.find(([id]) => id === kind)?.[1] ?? kind;

/** Whether an entry has all of the words, also in what stands beside its message. */
export function matches(e: LogEntry, text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const all = [e.text, e.problem, e.level, kindName(e.kind), e.from, ...e.fields.map(([, v]) => v)].join('\n').toLowerCase();
  return words.every((w) => all.includes(w));
}

const HELP: [RegExp, string][] = [
  [/connection refused|actively refused|connectex/i, 'Nothing answers at this address. Check that the program runs on that computer, and that the port is right.'],
  [/x509|certificate|tls: /i, 'cloudflared does not accept the certificate of your service. Look at the settings for certificates under Public hostnames.'],
  [/no such host|server misbehaving/i, 'The computer does not know the name of the service. Use its IP address, or localhost if it runs on the same computer.'],
  [/no route to host|network is unreachable/i, 'The computer that runs the tunnel does not reach this network.'],
  [/i\/o timeout|deadline exceeded|timed out/i, 'The service did not answer in time. It may be too busy, or a firewall drops the connection.'],
  [/malformed http response|server gave http response to https client/i, 'The service speaks another protocol. Choose HTTP instead of HTTPS, or the other way round, under Public hostnames.'],
];
/** What usually helps, for errors that many people meet. */
export const helpFor = (e: LogEntry) => (isBad(e) || e.problem ? HELP.find(([pattern]) => pattern.test(`${e.problem ?? ''} ${e.text}`))?.[1] : undefined);

/** One line of JSON for each entry, the oldest first, as cloudflared writes them itself. */
export const toFile = (list: LogEntry[]) => `${list.toReversed().map((e) => JSON.stringify(e.from ? { ...e.line, computer: e.from } : e.line)).join('\n')}\n`;
