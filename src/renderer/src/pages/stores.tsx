import type { ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { enc, get, useApi } from '../lib/api';
import { bytes, num } from '../lib/format';
import type { Row } from '../lib/resource';
import { Figures, Tile } from '../ui/figures';
import './moving.css';
import './stores.css';

/** Parts that the pages of D1, KV, R2, Hyperdrive and Pipelines share. */

/** A figure beside what Cloudflare gives away. `plan` says who has this limit. */
export function Allowance({ label, value, free, per, plan = 'Workers Free:', format = num }: { label: string; value: number | undefined; free: number; /** Such as "a day". Empty for something that is stored. */ per?: string; plan?: string; format?: (n: number) => string }) {
  const part = value === undefined ? 0 : Math.min(1, value / free);
  return (
    <Tile
      label={label} value={value === undefined ? '\u2013' : format(value)}
      note={<><span className="st-meter mv-track" aria-hidden><i className={part >= 1 ? 'full' : part >= 0.8 ? 'near' : undefined} style={{ width: `${part * 100}%` }} /></span>{plan} {format(free)}{per && ` ${per}`}</>}
    />
  );
}
export const size = (n: number) => bytes(n);

/** The line below the figures of a page. */
export const Remarks = ({ children }: { children: ReactNode }) => <p className="small muted">{children}</p>;

/** How many secrets an account may have. Above the stores, and above the secrets of one store. */
export function SecretsQuota({ parent }: { parent?: Row }) {
  const base = `/accounts/${useAccount().id}/secrets_store`;
  // The key begins like that of the list below it, so that it is loaded again after every change there.
  const query = useApi(['resource', parent ? `${base}/stores/${enc(parent.id)}/secrets` : `${base}/stores`, null, 'quota'], () => get<{ secrets: { quota: number; usage: number } }>(`${base}/quota`));
  return (
    <Figures query={query} what="how many secrets you have" needs="Secrets Store">
      {({ secrets: { quota, usage } }) => {
        const part = quota ? Math.min(1, usage / quota) : 0;
        return (
          <section className="card st-quota">
            <span>Secrets in all stores</span>
            <span className="mv-track" aria-hidden><i className={part >= 1 ? 'full' : part >= 0.8 ? 'near' : undefined} style={{ width: `${part * 100}%` }} /></span>
            <span className="muted">{num(usage)} of {num(quota)} used</span>
          </section>
        );
      }}
    </Figures>
  );
}
