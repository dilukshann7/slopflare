import { ChevronRight, CircleAlert, TriangleAlert } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, get, useAction, useApi } from '../lib/api';
import { num } from '../lib/format';
import type { Resource, Row } from '../lib/resource';
import { go } from '../lib/route';
import { configBody, configMoved, loggedOf, type Config, type Logging, type LogKind, type Todo } from '../lib/zt-gateway';
import { PARTS, read, selectorOf, type Around, type Names, type Policy, type Source } from '../lib/zt-policy';
import { Card } from '../ui/kit';
import { useResource } from '../ui/resource';
import './access.css';
import './trust.css';
import './zt-gateway.css';

/** Permission groups, as Cloudflare names them. */
export const NEEDS = 'Zero Trust', PII = 'Zero Trust: PII Read', STOP = 'Zero Trust Resilience';
const listOf = (page: string, id: string): Resource => SECTIONS[page].find((d) => d.id === id)!;
export const RULES = listOf('gateway', 'rules'), PLACES = listOf('gateway', 'locations'), CERTIFICATES = listOf('gateway', 'inspection'), DEVICES = listOf('devices', 'devices'), PROFILES = listOf('devices', 'profiles'), CHECKS = listOf('devices', 'posture');
const LISTS = listOf('gateway', 'lists'), NETWORKS = listOf('networks', 'virtual-networks'), DLP = listOf('dlp', 'profiles');

/* ---------- Names behind the IDs ---------- */

interface Category { id: number; name: string; class?: string; subcategories?: Category[] }
interface Known { id: number; name: string; application_type_id?: number }
/** Cloudflare's own group of dangers. Everything else says what a website is about. */
const DANGERS = 21;
export const useCategories = (enabled = true) => { const account = useAccount(); return useApi(['gateway-categories', account.id], async () => (await get<Category[] | null>(`/accounts/${account.id}/gateway/categories`)) ?? [], { enabled }); };
/** The apps that Cloudflare knows, and the kinds that they belong to. */
export const useKnownApps = (enabled = true) => { const account = useAccount(); return useApi(['gateway-apps', account.id], async () => (await get<Known[] | null>(`/accounts/${account.id}/gateway/app_types`)) ?? [], { enabled }); };

/** Loads only what is needed. A list that the token may not read leaves the IDs as they are. */
export function useGatewayNames(needed: Source[]): Names {
  const wants = (...s: Source[]) => s.some((x) => needed.includes(x));
  const categories = useCategories(wants('content', 'security')), apps = useKnownApps(wants('apps', 'types'));
  const lists = useResource(LISTS, undefined, wants('lists')).query, places = useResource(PLACES, undefined, wants('locations')).query, checks = useResource(CHECKS, undefined, wants('checks')).query, networks = useResource(NETWORKS, undefined, wants('networks')).query, profiles = useResource(DLP, undefined, wants('profiles')).query;
  return useMemo(() => {
    const rows = (q: { data?: { rows: Row[] }; error: Error | null }): [string, string][] | null | undefined => (q.data ? q.data.rows.map((r): [string, string] => [String(r.id), String(r.name || r.id)]) : q.error ? null : undefined);
    const by = (list: { name: string; id: number }[]) => list.map((c): [string, string] => [String(c.id), c.name]).sort(([, a], [, b]) => a.localeCompare(b));
    const groups = categories.data, none = categories.error ? null : undefined, lost = apps.error ? null : undefined;
    return {
      security: groups ? by(groups.find((c) => c.id === DANGERS)?.subcategories ?? []) : none,
      // Cloudflare blocks some of them for everybody already.
      content: groups ? by(groups.filter((c) => c.id !== DANGERS).flatMap((c) => (c.subcategories?.length ? c.subcategories : [c])).filter((c) => c.class !== 'blocked')) : none,
      apps: apps.data ? by(apps.data.filter((a) => a.application_type_id !== undefined && a.application_type_id !== null)) : lost, types: apps.data ? by(apps.data.filter((a) => a.application_type_id === undefined || a.application_type_id === null)) : lost,
      lists: rows(lists), locations: rows(places), checks: rows(checks), networks: rows(networks), profiles: rows(profiles),
    };
  }, [categories.data, categories.error, apps.data, apps.error, lists.data, lists.error, places.data, places.error, checks.data, checks.error, networks.data, networks.error, profiles.data, profiles.error]);
}
/** What has to be loaded to put policies into words. */
export const sourcesIn = (policies: Partial<Policy>[]): Source[] => [...new Set(policies.flatMap((p) => PARTS.flatMap((part) => (read(p[part]) ?? []).flat().flatMap((c): Source[] => (c.op.endsWith('list') ? ['lists'] : selectorOf(c.field).from ? [selectorOf(c.field).from!] : [])))))];
/** The kinds of lists, to offer only those that fit. */
export const useListTypes = (enabled: boolean) => { const { data } = useResource(LISTS, undefined, enabled).query; return (type?: string): [string, string][] => (data?.rows ?? []).filter((l) => l.type === type).map((l) => [String(l.id), String(l.name)]); };

/* ---------- Settings that several pages look at ---------- */

export const configKey = (account: string) => ['gateway-configuration', account];
export const useConfig = () => { const account = useAccount(); return useApi(configKey(account.id), async () => (await get<{ settings?: Config } | null>(`/accounts/${account.id}/gateway/configuration`))?.settings ?? {}); };
export const loggingKey = (account: string) => ['gateway-logging', account];
export const useLogging = () => { const account = useAccount(); return useApi(loggingKey(account.id), async () => (await get<Logging | null>(`/accounts/${account.id}/gateway/logging`)) ?? {}); };
/** Why a log is empty or has only a part. Undefined if everything is written down. */
export const loggedText = (l: Logging, kind: LogKind) => ({ all: undefined, blocks: 'Cloudflare only writes down what is blocked here.', none: 'Cloudflare writes nothing down here, so the log stays empty.' })[loggedOf(l, kind)];
export const deviceSettingsKey = (account: string) => ['device-settings', account];
export const useDeviceSettings = () => { const account = useAccount(); return useApi(deviceSettingsKey(account.id), async () => (await get<Row | null>(`/accounts/${account.id}/devices/settings`)) ?? {}); };
export const stoppedKey = (account: string) => ['devices-disconnected', account];
export const useStopped = () => { const account = useAccount(); return useApi(stoppedKey(account.id), () => get<{ disconnect?: boolean; timestamp?: string } | null>(`/accounts/${account.id}/devices/resilience/disconnect`)); };
/** Whether policies can do anything at all. */
export function useAround(): Around { const config = useConfig().data, device = useDeviceSettings().data; return useMemo(() => ({ inspects: config && !!config.tls_decrypt?.enabled, proxies: device?.gateway_proxy_enabled }), [config, device]); }

/** Sends the groups that change, with everything else that is in them, and looks whether Cloudflare took it. */
export function useSaveConfig(seen: Config, success: string, { inline, onDone }: { inline?: boolean; onDone?: () => void } = {}) {
  const account = useAccount(), path = `/accounts/${account.id}/gateway/configuration`, load = async () => (await get<{ settings?: Config } | null>(path))?.settings ?? {};
  return useAction(async (change: Row) => {
    const now = await load(), names = Object.keys(change);
    if (configMoved(seen, now, names)) throw new Error(`This was changed elsewhere after you opened it, so nothing was saved. ${inline ? 'Close this window and open it again.' : 'It is loaded again, so look at it first.'}`);
    await call({ method: 'PATCH', path, body: configBody(now, change) });
    const after = await load(), odd = names.some((n) => { const want = change[n], got = after[n]; return want && typeof want === 'object' ? Object.entries(want).some(([k, v]) => typeof v !== 'object' && !(!v && !got?.[k]) && got?.[k] !== v) : (want ?? null) !== (got ?? null); });
    if (odd) throw new Error('Cloudflare did not save this as you chose. Your plan may leave it out. Look at it in Cloudflare.');
  }, { success, refresh: [configKey(account.id)], needs: NEEDS, inline, onDone });
}

/* ---------- Small parts ---------- */

const FIRST = 4;
/** What somebody should look at. Nothing is shown while nothing is wrong. */
export function Look({ list }: { list: Todo[] }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  return (
    <Card title={<><h2>Worth a look</h2><span className="count">{list.length}</span></>}>
      <div className="ac-look">
        {(all ? list : list.slice(0, FIRST)).map((t) => <button key={t.title + t.text} type="button" className={t.level} onClick={() => go(...t.to)}>{t.level === 'bad' ? <CircleAlert size={18} /> : <TriangleAlert size={18} />}<span><b>{t.title}</b><p>{t.text}</p></span><ChevronRight size={16} /></button>)}
        {list.length > FIRST && !all && <button type="button" onClick={() => setAll(true)}><span /><span>Show {num(list.length - FIRST)} more</span><span /></button>}
      </div>
    </Card>
  );
}
/** One thing that can be set. */
export const Line = ({ title, children, control }: { title: ReactNode; children?: ReactNode; control?: ReactNode }) => <div className="setting"><div className="grow"><h3>{title}</h3>{children && <p className="break">{children}</p>}</div>{control}</div>;
/** Values with a name, in two columns. */
export const Facts = ({ list }: { list: [label: string, value: ReactNode, mono?: true][] }) => <dl className="kv-list">{list.map(([label, value, mono]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd className={mono ? 'mono' : undefined}>{value}</dd></div>)}</dl>;
export const Gone = ({ what, to }: { what: string; to: string[] }) => <Card><div className="empty"><h3>This {what} no longer exists</h3><p>It may have been deleted since the list was loaded.</p><button type="button" className="btn" onClick={() => go(...to)}>Show the list</button></div></Card>;
