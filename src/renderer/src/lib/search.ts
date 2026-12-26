/** Something that the search palette can open. Only names and addresses: chosen entries are remembered on disk. */
export interface Entry {
  label: string;
  /** Quieter text beside the label: the domain or product that the entry belongs to. */
  detail?: string;
  group: string;
  to: string[];
  /** Other words that find it. */
  words?: string;
  /** What others call exactly this. Typed as a whole, it means nothing else. */
  known?: string[];
  /** For an item without a page of its own: its row in the list at that address. */
  row?: { list: string; id: string };
  /** It has the name of a domain, and the domain itself is meant more often. */
  later?: true;
}

/** Part of every domain: a tab, a part of one, or something to do there. */
export interface Place {
  /** `{zone}` stands for the domain's name. */
  label: string;
  group: string;
  to: string[];
  words?: string;
  known?: string[];
}

export interface Domain {
  id: string;
  name: string;
}

const PER_GROUP = 7;
/** Of something that is known by what was typed. Only the whole name of an item comes before it. */
const KNOWN = 0.5;

const LETTER = /[a-z0-9]/;
/** How well a word fits: 0 is the whole label, null is no match. */
function fit(word: string, label: string, more = ''): number | null {
  const at = label.indexOf(word);
  if (at === 0) return label.length === word.length ? 0 : 1;
  if (at > 0 && !LETTER.test(label[at - 1])) return 2;
  // A word that starts like this says more than one that has it somewhere: "dex" is no index, and "rum" no spectrum.
  for (let i = more.indexOf(word); i >= 0; i = more.indexOf(word, i + 1)) if (!LETTER.test(more[i - 1] ?? '')) return 5;
  return at > 0 ? 5.5 : more.includes(word) ? 6 : null;
}

function rate(words: string[], label: string, more?: string): number | null {
  let sum = 0;
  for (const word of words) {
    const n = fit(word, label, more);
    if (n === null) return null;
    sum += n;
  }
  return sum;
}

/**
 * Every word has to match. Domains and their places are matched separately, so that 500 domains
 * with 40 places each stay cheap: only the best few pairs are ever put together.
 */
export function search(text: string, entries: Entry[], domains: Domain[], places: Place[]): Entry[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean), whole = words.join(' ');
  if (!words.length) return [];
  const found: { entry: Entry; score: number }[] = [];
  for (const entry of entries) {
    const score = entry.known?.includes(whole) ? KNOWN : rate(words, entry.label.toLowerCase(), `${entry.detail ?? ''} ${entry.words ?? ''}`.toLowerCase());
    if (score !== null) found.push({ entry, score: entry.later ? score + 0.5 : score });
  }

  // For every word: how well it fits each place. A place that no word fits only shows up for a domain that is named.
  const spots = places.map((place, order) => {
    const label = place.label.replace('{zone}', '').toLowerCase(), more = (place.words ?? '').toLowerCase();
    return { place, order, fits: words.map((w) => fit(w, label, more)) };
  });
  const named: { zone: Domain; fits: (number | null)[]; score: number }[] = [];
  const pairs: { zone: Domain; place: Place; score: number }[] = [];
  for (const zone of domains) {
    const name = zone.name.toLowerCase();
    const fits = words.map((w) => fit(w, name));
    if (fits.every((n) => n !== null)) named.push({ zone, fits, score: fits.reduce<number>((a, n) => a + n!, 0) });
    for (const spot of spots) {
      let score = 0, byPlace = false;
      for (let i = 0; i < words.length; i++) {
        const here = fits[i], there = spot.fits[i];
        if (here === null && there === null) { score = -1; break; }
        if (here === null || (there !== null && there < here)) byPlace = true;
        score += Math.min(here ?? 9, there ?? 9);
      }
      if (spot.place.known?.includes(whole)) pairs.push({ zone, place: spot.place, score: KNOWN + spot.order / 100 });
      else if (score >= 0 && byPlace) pairs.push({ zone, place: spot.place, score: score + spot.order / 100 });
    }
  }
  const pair = (zone: Domain, place: Place): Entry => ({
    label: place.label.replace('{zone}', zone.name), detail: place.label.includes('{zone}') ? undefined : zone.name, group: place.group, to: ['zones', zone.id, ...place.to],
  });
  named.sort((a, b) => a.score - b.score || a.zone.name.length - b.zone.name.length);
  for (const { zone, score } of named) found.push({ entry: { label: zone.name, group: 'Domains', to: ['zones', zone.id] }, score });
  for (const { zone, place, score } of pairs) found.push({ entry: pair(zone, place), score });
  // A search for one domain also offers what is in it.
  if (named.length && (named.length === 1 || named[0].score === 0)) places.forEach((place, i) => found.push({ entry: pair(named[0].zone, place), score: 6 + i / 100 }));

  return grouped(found.sort((a, b) => a.score - b.score).map((f) => f.entry));
}

/** Puts the entries of a group together. The group with the best entry comes first. */
function grouped(entries: Entry[]): Entry[] {
  const groups = new Map<string, Entry[]>();
  const seen = new Set<string>();
  for (const entry of entries) {
    const id = `${entry.group} ${placeOf(entry)} ${entry.label}`;
    const list = groups.get(entry.group) ?? [];
    if (list.length >= PER_GROUP || seen.has(id)) continue;
    seen.add(id);
    groups.set(entry.group, [...list, entry]);
  }
  return [...groups.values()].flat();
}

const MAX_RECENT = 6;
const key = (account: string) => `recent:${account}`;

/** Of a DNS record only the type: its value can be a secret or a hidden address, and this list stays on the disk. */
const kept = <T extends Omit<Entry, 'group'>>(e: T): T => (e.row?.list === 'dns-records' ? { ...e, detail: e.detail?.split(' ')[0] } : e);

export function recent(account: string): Entry[] {
  try {
    const text = localStorage.getItem(key(account)) ?? '[]', list: unknown = JSON.parse(text);
    if (!Array.isArray(list)) return [];
    const good: Entry[] = list.filter((e) => typeof e?.label === 'string' && Array.isArray(e.to) && e.to.every((p: unknown) => typeof p === 'string')).map(kept);
    // Earlier versions kept the value as well.
    if (good.some((e, i) => e.detail !== list[i]?.detail)) localStorage.setItem(key(account), JSON.stringify(good));
    return good;
  } catch {
    return [];
  }
}

const placeOf = ({ to, row }: Entry) => [...to, row?.id].join('/');
export function remember(account: string, { label, detail, to, row }: Entry) {
  const one = kept({ label, detail, to, ...(row && { row }) });
  const list = [one, ...recent(account).filter((e) => placeOf(e) !== placeOf(one as Entry))];
  localStorage.setItem(key(account), JSON.stringify(list.slice(0, MAX_RECENT)));
}

/* ---------- Records of a domain ---------- */

/**
 * What to look for among the DNS records, and in which domain: a name below one of the domains, or other words beside its name.
 * Null if no domain is named.
 */
export function recordSearch(text: string, domains: Domain[]): { zone: Domain; words: string; /** A name was typed, so it can hardly mean anything else. */ sure: boolean } | null {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  // The longest name fits best: a part of a domain can be a domain of its own.
  const known = [...domains].sort((a, b) => b.name.length - a.name.length);
  for (const zone of known) {
    const name = zone.name.toLowerCase(), below = words.find((w) => w.endsWith(`.${name}`));
    if (below) return { zone, words: below, sure: true };
    if (words.includes(name) && words.length > 1) return { zone, words: words.filter((w) => w !== name).join(' '), sure: false };
  }
  return null;
}
