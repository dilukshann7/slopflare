/** Figures of sign-ins at Access: what is asked for, and what the answers mean. */
import { compares, figures } from './data-metrics';
import type { Range } from './ranges';
import type { Row } from './resource';

const SET = 'accessLoginRequestsAdaptiveGroups';
/** Cloudflare answers with at most so many groups. */
export const MOST = 10_000;

type Ok = { isSuccessfulLogin: number };
type By<D> = { count: number; dimensions: D };
export interface SignIns {
  slots: By<{ slot: string } & Ok>[];
  before: By<Ok>[];
  crowd: By<{ slot: string; userUuid: string }>[];
  people: By<{ userUuid: string } & Ok>[];
  apps?: By<{ appId: string } & Ok>[];
  places: By<{ country: string } & Ok>[];
  ways: By<{ identityProvider: string } & Ok>[];
}
/** The sign-ins of all applications, or of one. */
export async function loadSignIns(account: string, range: Range, app?: string): Promise<SignIns & { range: Range }> {
  const { since, until, before, field } = range, compare = compares(range), only = app ? ', appId: $app' : '', now = `datetime_geq: $since, datetime_leq: $until${only}`;
  const list = (limit: number, dimensions: string) => `${SET}(limit: ${limit}, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { ${dimensions} isSuccessfulLogin } }`;
  const data = await figures<SignIns>(account, `query AccessSignIns($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}${app ? ', $app: string!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${SET}(limit: 2000, filter: { ${now} }) { count dimensions { slot: ${field} isSuccessfulLogin } }
      ${compare ? `before: ${SET}(limit: 2, filter: { datetime_geq: $before, datetime_lt: $since${only} }) { count dimensions { isSuccessfulLogin } }` : ''}
      crowd: ${SET}(limit: ${MOST}, filter: { ${now}, isSuccessfulLogin: 1 }, orderBy: [count_DESC]) { count dimensions { slot: ${field} userUuid } }
      people: ${list(500, 'userUuid')}
      ${app ? '' : `apps: ${list(200, 'appId')}`}
      places: ${list(200, 'country')}
      ways: ${list(50, 'identityProvider')}
    } }
  }`, { since, until, ...(compare && { before }), ...(app && { app }) });
  return { range, slots: [], before: [], crowd: [], people: [], apps: [], places: [], ways: [], ...data };
}

export const sum = (list: By<unknown>[]) => list.reduce((n, g) => n + g.count, 0);
export const letIn = <D extends Ok>(list: By<D>[]) => list.filter((g) => g.dimensions.isSuccessfulLogin === 1);
export const refused = <D extends Ok>(list: By<D>[]) => list.filter((g) => g.dimensions.isSuccessfulLogin !== 1);

/** How many different people signed in at each point and in all. A person who came twice counts once. Null if there are more than Cloudflare answers with. */
export function crowdOf({ points, step }: Range, crowd: SignIns['crowd']): { all: number; course: number[] } | null {
  if (crowd.length >= MOST) return null;
  const found = points.map(() => new Set<string>()), all = new Set<string>();
  for (const { dimensions: { slot, userUuid } } of crowd) {
    // Programs have no user.
    if (!userUuid) continue;
    all.add(userUuid);
    found[Math.floor((Date.parse(slot.length === 10 ? `${slot}T00:00:00Z` : slot) - points[0]) / step)]?.add(userUuid);
  }
  return { all: all.size, course: found.map((s) => s.size) };
}

export interface Person extends Row {
  id: string;
  uid?: string;
  seat_uid?: string;
  email?: string;
  name?: string;
  access_seat?: boolean;
  gateway_seat?: boolean;
  last_successful_login?: string | null;
  active_device_count?: number;
}
/** The user behind an ID in the figures. Cloudflare has two IDs for each. */
export const personOf = (people: Row[] | undefined, id: string) => people?.find((p) => p.uid === id || p.id === id) as Person | undefined;
export const personName = (p: Person) => String(p.name || p.email || p.id);

/* ---------- Seats ---------- */

/** People who use a seat of the plan. Access and Gateway together count as one. */
export const seated = (people: Row[]) => people.filter((p) => p.access_seat || p.gateway_seat) as Person[];
const DAY = 86_400_000;
/** Those who signed in last stand at the end. */
export const byLogin = (people: Person[]) => [...people].sort((a, b) => String(a.last_successful_login ?? '').localeCompare(String(b.last_successful_login ?? '')));
/**
 * Those who have not signed in for so many days, the longest first. Somebody who never did counts from the beginning.
 * Whoever has a registered device is left out: Gateway works there every day without another sign-in, and it would be disconnected.
 */
export const idle = (people: Person[], days: number, now = Date.now()) => byLogin(people.filter((p) => !p.active_device_count && !(now - Date.parse(p.last_successful_login ?? p.created_at ?? '') < days * DAY)));
/** The body for PATCH …/access/seats. A seat is only free when both are off. */
export const freeBody = (people: Person[]) => people.map((p) => ({ seat_uid: p.seat_uid, access_seat: false, gateway_seat: false }));
/** What it means, before somebody agrees. */
export const freed = (one: boolean) => `${one ? 'This person no longer counts for your bill, and the' : 'They no longer count for your bill, and their'} devices leave your organization, so they have to join again. This does not lock anybody out: who signs in again takes a seat again.`;
