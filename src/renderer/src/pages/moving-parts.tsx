import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, useApi } from '../lib/api';
import type { Bucket } from '../lib/types';
import { CopyButton, Field } from '../ui/kit';
import { Example } from '../ui/steps';
import './moving.css';

/** Where a bucket keeps its files. Cloudflare lists the buckets of each place on their own. */
export const PLACES: [string, string][] = [['default', 'Global'], ['eu', 'European Union'], ['us', 'United States'], ['fedramp', 'FedRAMP']];
export const placeName = (id?: string) => (id && id !== 'default' ? (PLACES.find(([p]) => p === id)?.[1] ?? id) : undefined);

export function useBuckets(jurisdiction = 'default') {
  const account = useAccount();
  return useApi(['r2', account.id, 'choices', jurisdiction], async () => {
    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const res = await call<{ buckets: Bucket[] }>({ path: `/accounts/${account.id}/r2/buckets`, query: { per_page: 1000, cursor }, jurisdiction });
      names.push(...(res.result?.buckets ?? []).map((b) => b.name));
      cursor = res.resultInfo?.cursor || undefined;
    } while (cursor && names.length < 5000);
    return names;
  });
}

/** Chooses an R2 bucket of this account. Without the permission to list them, its name can be typed. */
export function BucketFields({ value, place, onChange, places = true, label = 'Bucket' }: { value: string; place: string; onChange: (bucket: string, place: string) => void; /** False where only global buckets work. */ places?: boolean; label?: string }) {
  const query = useBuckets(place), list = query.data;
  return (
    <div className="mv-pair">
      {query.error && !list ? (
        <Field label={label} hint={`Enter its name, because the list could not be loaded. ${query.error.message}`}><input value={value} spellCheck={false} onChange={(e) => onChange(e.target.value, place)} /></Field>
      ) : (
        <Field label={label} hint={list && !list.length ? 'There is no bucket here yet. Create one under R2 buckets first.' : undefined}>
          <select value={value} onChange={(e) => onChange(e.target.value, place)}>
            <option value="">{list ? 'Choose a bucket' : 'Loading'}</option>
            {list?.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </Field>
      )}
      {places && <Field label="Where its files are stored"><select value={place} onChange={(e) => onChange('', e.target.value)}>{PLACES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>}
    </div>
  );
}

/** The two halves of a key for S3 or R2. They stay in the form only. */
export function KeyFields({ id, secret, onChange }: { id: string; secret: string; onChange: (id: string, secret: string) => void }) {
  return (
    <div className="mv-pair">
      <Field label="Access key ID"><input className="mono" value={id} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value, secret)} /></Field>
      <Field label="Secret access key"><input className="mono" type="password" value={secret} autoComplete="off" spellCheck={false} onChange={(e) => onChange(id, e.target.value)} /></Field>
    </div>
  );
}

export const Web = ({ to, children }: { to: string; children: ReactNode }) => <button type="button" className="link go" onClick={() => bridge.openExternal(to)}>{children} <ExternalLink size={12} /></button>;
export const R2_TOKENS = 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens';

/** How to get a key for a bucket. Only the dashboard can make one that shows both halves. */
export function R2KeyHelp({ right, bucket }: { right: string; bucket?: string }) {
  return (
    <ol className="mv-help">
      <li>Open <Web to={R2_TOKENS}>R2 API tokens</Web> in the dashboard and create a token.</li>
      <li>Choose the permission <b>{right}</b>{bucket ? <> and only the bucket <b>{bucket}</b></> : ' and only the bucket that is used here'}.</li>
      <li>Cloudflare shows the access key ID and the secret access key once. Copy both of them here.</li>
    </ol>
  );
}

export const Code = ({ text, label }: { text: string; label: string }) => <Example text={text} label={label}><CopyButton text={text} label={`Copy ${label.toLowerCase()}`} /></Example>;
export const NotKept = () => <p className="muted small">Slopflare sends the key to Cloudflare and does not keep it. It cannot be shown again.</p>;
