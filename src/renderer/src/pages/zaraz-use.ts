import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import { bridge, call, CfError, get, useAction, useApi } from '../lib/api';
import type { Zone } from '../lib/types';
import { addSecrets, applyChange, changes, hasSecrets, hide, same, secretsProblem, type Config, type Doc } from '../lib/zaraz';

/** Cloudflare asks for the highest level to publish, and it covers everything else. */
export const NEEDS = 'Zaraz';
export const READS = 'Zaraz Read';

/** What one look at the domain found. A change is only sent while this is still true. */
export interface Setup {
  doc: Doc;
  /** Changes reach visitors at once. Otherwise they are a draft until somebody publishes. */
  live: boolean;
}

/** A form says on its button when visitors get the change. */
export const saveLabel = ({ live }: Setup) => (live ? 'Save and go live' : 'Save');

export const baseOf = (zone: Zone) => `/zones/${zone.id}/settings/zaraz`;
const keyOf = (zone: Zone, ...rest: unknown[]) => ['zaraz', zone.id, ...rest];
export const dashboard = (zone: Zone, page: 'zaraz' | 'consent' | 'settings' | 'history' | 'monitoring' | 'plans' = 'zaraz') => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/tag-management/${page}`);

/** The newest document, draft or not. A domain that never used Zaraz starts from Cloudflare's default. */
async function loadConfig(zone: Zone): Promise<Config> {
  const config = await get<Config | null>(`${baseOf(zone)}/config`).catch((error) => {
    if (error instanceof CfError && error.status === 404) return null;
    throw error;
  });
  return config && Object.keys(config).length ? config : get<Config>(`${baseOf(zone)}/default`);
}

/** The document that visitors get, with the values of private variables. It must not be kept. */
const loadPublished = (zone: Zone) => get<Config>(`${baseOf(zone)}/export`);

async function look(zone: Zone): Promise<{ raw: Config; live: boolean }> {
  const [raw, workflow] = await Promise.all([loadConfig(zone), get<string>(`${baseOf(zone)}/workflow`)]);
  return { raw, live: workflow !== 'preview' };
}

export const useSetup = (zone: Zone) => useApi<Setup>(keyOf(zone, 'setup'), async () => {
  const { raw, live } = await look(zone);
  return { doc: hide(raw), live };
});

/** What visitors get, as far as it may be shown. Only drafts can differ from it. */
const usePublished = (zone: Zone, setup: Setup) => useApi<Doc>(keyOf(zone, 'published'), async () => hide(await loadPublished(zone)), { enabled: !setup.live });

export function useDraft(zone: Zone, setup: Setup) {
  const published = usePublished(zone, setup);
  return { published, changes: !setup.live && published.data ? changes(published.data, setup.doc) : undefined };
}

export interface HistoryRow {
  id: number;
  description?: string;
  createdAt: string;
  updatedAt: string;
  userId: string;
}

export const useVersions = (zone: Zone, limit: number) => useApi(keyOf(zone, 'history', limit), async () => (await get<HistoryRow[] | null>(`${baseOf(zone)}/history`, { offset: 0, limit, sortField: 'updated_at', sortOrder: 'DESC' })) ?? [], { keep: true });

export const useVersion = (zone: Zone, id: number) => useApi<Doc>(keyOf(zone, 'version', id), async () => {
  const found = await get<Record<string, { config: Config } | null>>(`${baseOf(zone)}/history/configs`, { ids: String(id) });
  const config = found?.[id]?.config;
  if (!config) throw new Error('Cloudflare no longer has this version.');
  return hide(config);
});

/** Reads everything again, and stops if somebody changed it since `seen`, or if the change would now reach visitors sooner than the person was told. */
async function unchanged(zone: Zone, seen: Setup, dialog?: boolean): Promise<Config> {
  const { raw, live } = await look(zone);
  const again = dialog ? 'Close this window and open it again, so that the other change is not lost.' : 'You see the new state now. Please try again.';
  if (live !== seen.live) throw new Error(`Somebody changed when changes go live, so nothing was saved. ${again}`);
  if (!same(hide(raw), seen.doc)) throw new Error(`This was changed elsewhere after you opened it, so nothing was saved. ${again}`);
  return raw;
}

interface Save {
  seen: Setup;
  /** Edits a copy of the document. */
  change: (config: Config) => void;
  done: string;
  /** Sent from a window, which shows the error itself. */
  dialog?: boolean;
}

/**
 * Changes something, and looks at the domain again before the window closes. The next window would
 * otherwise start from the old state, and take this change for one that somebody else made.
 * `reaches` says whether visitors get something else now, so that the version they had is forgotten.
 */
function useChange<V>(zone: Zone, change: (vars: V) => Promise<unknown>, reaches: (vars: V) => boolean, options: Omit<NonNullable<Parameters<typeof useAction<V>>[1]>, 'refresh' | 'needs'>) {
  const client = useQueryClient();
  return useAction<V>(async (vars) => {
    await change(vars);
    if (reaches(vars)) void client.resetQueries({ queryKey: keyOf(zone, 'published') });
    await client.refetchQueries({ queryKey: keyOf(zone, 'setup') });
  }, { ...options, refresh: [keyOf(zone)], needs: NEEDS, tag: keyOf(zone) });
}

/** Something is being saved, in whichever part of the page. What is on the screen is old in a moment, so nothing else may start from it. */
export const useBusy = (zone: Zone) => useIsMutating({ mutationKey: keyOf(zone) }) > 0;

/** Replaces the document with itself plus one change. */
export function useSave(zone: Zone, onDone?: () => void) {
  return useChange<Save>(zone, async ({ seen, change, dialog }) => {
    const raw = await unchanged(zone, seen, dialog);
    if (same(applyChange(raw, seen.doc, change), raw)) return;
    // Cloudflare's answer lacks the values of private variables, and its documentation does not say that they stay if they are missing in a request. What is published is known. A draft can have newer ones, which must not be replaced.
    if (seen.live && hasSecrets(raw)) {
      addSecrets(raw, await loadPublished(zone).catch((error) => {
        if (error instanceof CfError && error.status === 404) return {} as Config;
        throw new Error('Slopflare could not read the private variables, which have to be sent back with every change. Nothing was saved.', { cause: error });
      }));
    }
    const next = applyChange(raw, seen.doc, change), problem = seen.live && secretsProblem(raw, next);
    if (problem) throw new Error(problem);
    await call({ method: 'PUT', path: `${baseOf(zone)}/config`, body: next });
  }, ({ seen }) => seen.live, { success: ({ done, seen }) => (seen.live ? done : `${done} in the draft`), inline: ({ dialog }) => !!dialog, onDone });
}

export function usePublish(zone: Zone, onDone: () => void) {
  return useChange<{ seen: Setup; note: string }>(zone, async ({ seen, note }) => {
    await unchanged(zone, seen, true);
    await call({ method: 'POST', path: `${baseOf(zone)}/publish`, ...(note.trim() && { body: note.trim() }) });
  }, () => true, { success: 'Published', inline: true, onDone });
}

/** Makes the draft the same as what visitors get. */
export function useDiscard(zone: Zone) {
  return useChange<Setup>(zone, async (seen) => {
    await unchanged(zone, seen);
    await call({ method: 'PUT', path: `${baseOf(zone)}/config`, body: await loadPublished(zone) });
  }, () => false, { success: 'Draft discarded' });
}

export function useWorkflow(zone: Zone) {
  return useChange<{ seen: Setup; live: boolean }>(zone, async ({ seen, live }) => {
    await unchanged(zone, seen);
    // Cloudflare takes the bare word here, without quotes.
    await call({ method: 'PUT', path: `${baseOf(zone)}/workflow`, text: live ? 'realtime' : 'preview', contentType: 'text/plain' });
  }, () => true, { success: ({ live }) => (live ? 'Changes go live at once now' : 'Changes wait until you publish them now') });
}

export function useRestore(zone: Zone, onDone: () => void) {
  return useChange<{ seen: Setup; id: number }>(zone, async ({ seen, id }) => {
    await unchanged(zone, seen, true);
    await call({ method: 'PUT', path: `${baseOf(zone)}/history`, body: id });
  }, ({ seen }) => seen.live, { success: ({ seen }) => (seen.live ? 'Version restored' : 'Version restored as your draft'), inline: true, onDone });
}
