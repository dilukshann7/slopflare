import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Info } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, explain, useAction, useApi } from '../lib/api';
import { AGE_UNITS, ageText, deletesMore, hasCatalog, maintenanceChange, maintenanceForm, maintenanceProblem, SIZES, type CatalogInfo, type MaintenanceForm } from '../lib/catalog';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Field, FormError, Switch } from '../ui/kit';
import { toast } from '../ui/toast';
import { R2_TOKENS, Web } from './moving-parts';
import type { BucketPlace } from './r2-transfers';
import './r2-parts.css';

const NEEDS = 'Workers R2 Data Catalog';
const DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/data-catalog/overview';
const PRICES = 'https://developers.cloudflare.com/basin-catalog/platform/pricing/';

/** The catalog of a bucket, which lets tools for data analysis read and write Apache Iceberg tables in it. */
export function DataCatalog({ target }: { target: BucketPlace }) {
  return (
    <Card title="Data catalog" actions={hasCatalog(target.jurisdiction) && <Button onClick={() => bridge.openExternal(DASHBOARD)}>Tables in the dashboard <ExternalLink size={13} /></Button>}>
      {hasCatalog(target.jurisdiction) ? <Catalog target={target} /> : <p className="muted s-none">Cloudflare does not offer the catalog for buckets with a guaranteed jurisdiction, except for FedRAMP.</p>}
    </Card>
  );
}

type Open = 'enable' | 'maintenance' | 'token' | null;

function Catalog({ target: { name, jurisdiction } }: { target: BucketPlace }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/basin-catalog/${enc(name)}`;
  const key = ['r2-catalog', path];
  const query = useApi(key, async () => {
    try {
      return (await call<CatalogInfo>({ path })).result ?? null;
    } catch (e) {
      if (e instanceof CfError && e.status === 404) return null;
      throw e;
    }
  });
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const disable = useAction(() => call({ method: 'POST', path: `${path}/disable` }), { success: 'The data catalog is off', refresh: [key], needs: NEEDS });
  const askDisable = async () => {
    if (await ask({ title: `Turn off the data catalog of ${name}?`, body: 'Programs that use the catalog can no longer reach its tables, from this moment on. The files and what the catalog knows stay, and are there again if you turn it on later.', action: 'Turn off' })) disable.mutate();
  };
  return (
    <Async query={query} rows={2} needs={`${NEEDS} Read`}>
      {(catalog) => {
        if (catalog && (catalog.jurisdiction ?? 'default') !== jurisdiction) return <p className="muted s-none">Another bucket with this name, but in another jurisdiction, has a catalog already. Cloudflare allows only one per name.</p>;
        if (catalog?.status !== 'active') return (
          <div className="setting">
            <div className="grow"><h3>{catalog ? 'The catalog is off' : 'No catalog yet'}</h3><p>{catalog ? 'Its tables are still there, and can be used again once it is on.' : 'It lets tools such as Spark, DuckDB and PyIceberg read and write Apache Iceberg tables in this bucket. Cloudflare calls it Basin Catalog.'}</p></div>
            <Button onClick={() => setOpen('enable')}>Turn on</Button>
            {open === 'enable' && <Enable path={path} refresh={key} name={name} jurisdiction={jurisdiction} first={!catalog} onClose={close} />}
          </div>
        );
        const now = maintenanceForm(catalog.maintenance_config ?? {}), known = !!catalog.maintenance_config, token = catalog.credential_status === 'present';
        return (
          <>
            <dl className="kv-list r2-facts">
              <dt>Status</dt><dd><Badge status="active" label="On" /></dd>
              <Fact label="Address" text={catalog.catalog_uri} copy="Copy address of the catalog" />
              <Fact label="Name (warehouse)" text={catalog.name} copy="Copy name of the catalog" />
            </dl>
            <div className="setting"><div className="grow"><h3>Programs that use it</h3><p>They need the address, the name and an API token. For a token, open <Web to={R2_TOKENS}>R2 API tokens</Web> and choose Admin Read &amp; Write, or Admin Read only for programs that only read.</p></div></div>
            <div className="setting">
              <div className="grow">
                <h3>Automatic maintenance</h3>
                {known ? (
                  <>
                    <p>{now.compact ? `Small files are combined into files of about ${now.size} MB.` : 'Small files are not combined.'}</p>
                    <p>{now.expire ? `Snapshots older than ${ageText(now.age + now.unit)} are deleted, except for the newest ${Number(now.least).toLocaleString('en-US')} of each table.` : 'Old snapshots are kept.'}</p>
                  </>
                ) : <p>Cloudflare did not say how it is set.</p>}
              </div>
              <Button onClick={() => setOpen('maintenance')}>Change maintenance</Button>
            </div>
            <div className="setting">
              <div className="grow"><h3>Token for maintenance</h3><p>{token ? 'Cloudflare has a token to work on the files with.' : 'There is none yet. Without it, Cloudflare cannot maintain the tables.'}</p></div>
              <Button onClick={() => setOpen('token')}>{token ? 'Replace token' : 'Add token'}</Button>
            </div>
            <div className="setting"><div className="grow"><h3>Turn off</h3><p>The files stay in the bucket.</p></div><Button kind="danger" busy={disable.isPending} onClick={askDisable}>Turn off catalog</Button></div>
            {open === 'maintenance' && <MaintenanceDialog path={path} refresh={key} name={name} now={now} known={known} token={token} onClose={close} />}
            {open === 'token' && <TokenDialog path={path} refresh={key} name={name} replaces={token} onClose={close} />}
          </>
        );
      }}
    </Async>
  );
}

const Fact = ({ label, text, copy }: { label: string; text?: string; copy: string }) => (text ? <><dt>{label}</dt><dd className="row"><span className="mono break grow">{text}</span><CopyButton text={text} label={copy} /></dd></> : null);
const Note = ({ children }: { children: ReactNode }) => <div className="note-box"><Info size={15} /><span className="break">{children}</span></div>;

function TokenField({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
  return (
    <>
      <Field label="API token for maintenance"><input className="mono" type="password" autoComplete="off" value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} /></Field>
      <p className="small muted">Make one only for this. Open <Web to={R2_TOKENS}>R2 API tokens</Web>, choose Admin Read &amp; Write, and copy the token value here. Cloudflare keeps it and uses it to work on the files in {name}. Slopflare does not keep it.</p>
    </>
  );
}
const isToken = (text: string) => /^[\x21-\x7e]{20,}$/.test(text.trim());

/** Runs a change with a token in it. Not a mutation of the query client, which would remember the token for some minutes. */
function useSecretly(refresh: string[], onDone: () => void) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const run = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setAttempt((n) => n + 1);
    try {
      await work();
      toast.ok(done);
      onDone();
    } catch (e) {
      setError(explain(e, NEEDS));
    } finally {
      setBusy(false);
      // Some of several changes may have worked.
      void client.invalidateQueries({ queryKey: refresh });
    }
  };
  return { run, busy, setError, form: <FormError error={error} attempt={attempt} /> };
}

interface DialogProps {
  path: string;
  refresh: string[];
  name: string;
  onClose: () => void;
}

function Enable({ path, refresh, name, jurisdiction, first, onClose }: DialogProps & { jurisdiction: string; /** Never had a catalog. */ first: boolean }) {
  const [token, setToken] = useState('');
  const { run, busy, form } = useSecretly(refresh, onClose);
  // Cloudflare asks for it only here.
  const needed = first && jurisdiction === 'fedramp';
  const submit = () => {
    if (needed && !isToken(token)) return;
    void run(() => call({ method: 'POST', path: `${path}/enable`, body: { jurisdiction, ...(needed && { credential: { token: token.trim() } }) } }), 'The data catalog is on');
  };
  return (
    <Dialog title={`Turn on the data catalog of ${name}?`} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={needed && !isToken(token)}>Turn on</Button></>}>
      <p>Programs with the right API token can then keep tables in this bucket. Files that are in it already stay as they are.</p>
      <p className="muted">1 million catalog operations a month are free. After that, Cloudflare charges $9 per million, besides the usual costs of R2. <Web to={PRICES}>Prices</Web></p>
      <p className="muted">Do not delete or change files of a table by hand. That can destroy the table.</p>
      {needed && <TokenField name={name} value={token} onChange={setToken} />}
      {form}
    </Dialog>
  );
}

function TokenDialog({ path, refresh, name, replaces, onClose }: DialogProps & { replaces: boolean }) {
  const [token, setToken] = useState('');
  const { run, busy, form } = useSecretly(refresh, onClose);
  return (
    <Dialog title={replaces ? 'Replace the token for maintenance' : 'Add a token for maintenance'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => { if (isToken(token)) void run(() => call({ method: 'POST', path: `${path}/credential`, body: { token: token.trim() } }), 'Token saved at Cloudflare'); }} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!isToken(token)}>Save token</Button></>}>
      <TokenField name={name} value={token} onChange={setToken} />
      {form}
    </Dialog>
  );
}

function MaintenanceDialog({ path, refresh, name, now: given, known, token: hasToken, onClose }: DialogProps & { now: MaintenanceForm; known: boolean; token: boolean }) {
  // As it was when the window opened, because it is loaded again meanwhile.
  const [now] = useState(given);
  const [form, setForm] = useState(now), [token, setToken] = useState('');
  const { run, busy, setError, form: problem } = useSecretly(refresh, onClose);
  const set = (change: Partial<MaintenanceForm>) => { setForm((f) => ({ ...f, ...change })); setError(null); };
  const change = maintenanceChange(now, form);
  const needed = !hasToken && (form.compact || form.expire);
  const submit = async () => {
    const wrong = maintenanceProblem(form) ?? (needed && !isToken(token) ? 'Paste an API token. Cloudflare needs one for maintenance.' : null);
    setError(wrong);
    if (wrong || busy) return;
    if (!change && !needed) return onClose();
    if (deletesMore(now, form) && !(await ask({ title: 'Delete old snapshots?', body: `Cloudflare deletes snapshots of all tables in ${name} that are older than ${ageText(form.age + form.unit)}, and the data that only they hold. The newest ${Number(form.least).toLocaleString('en-US')} of each table stay. Deleted snapshots cannot be brought back.`, action: 'Delete old snapshots' }))) return;
    void run(async () => {
      if (change && maintenanceChange(now, maintenanceForm((await call<CatalogInfo>({ path })).result?.maintenance_config ?? {}))) throw new Error('The maintenance was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.');
      if (needed) await call({ method: 'POST', path: `${path}/credential`, body: { token: token.trim() } });
      if (change) await call({ method: 'POST', path: `${path}/maintenance-configs`, body: change });
    }, 'Maintenance saved');
  };
  return (
    <Dialog wide title="Maintenance of the tables" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!change && !needed}>Save</Button></>}>
      {!known && <Note>Cloudflare did not say how maintenance is set now. The values below are its usual ones.</Note>}
      <div className="r2-choice">
        <div className="row between"><div className="grow"><b>Combine small files</b><p className="small muted">Makes queries of large tables faster. 10 GB and 1 million files a month are free. After that, Cloudflare charges $0.005 per GB and $2 per million files. <Web to={PRICES}>Prices</Web></p></div><Switch label="Combine small files" checked={form.compact} onChange={(compact) => set({ compact })} /></div>
        {form.compact && <Field label="Size of the combined files"><select value={form.size} onChange={(e) => set({ size: e.target.value })}>{[...new Set([...SIZES, form.size])].map((n) => <option key={n} value={n}>{n} MB</option>)}</select></Field>}
      </div>
      <div className="r2-choice">
        <div className="row between"><div className="grow"><b>Delete old snapshots</b><p className="small muted">Every change of a table leaves a snapshot of how it was before. Without old ones, the bucket needs less storage.</p></div><Switch label="Delete old snapshots" checked={form.expire} onChange={(expire) => set({ expire })} /></div>
        {form.expire && (
          <div className="cols">
            <Field label="Older than"><input inputMode="numeric" value={form.age} onChange={(e) => set({ age: e.target.value.trim() })} /></Field>
            <Field label="Unit of the age"><select value={form.unit} onChange={(e) => set({ unit: e.target.value })}>{AGE_UNITS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
            <Field label="Always keep at least"><input inputMode="numeric" value={form.least} onChange={(e) => set({ least: e.target.value.trim() })} /></Field>
          </div>
        )}
      </div>
      <p className="small muted">This is for all tables of the catalog. A table can have its own settings, which the dashboard shows.</p>
      {needed && <TokenField name={name} value={token} onChange={setToken} />}
      {problem}
    </Dialog>
  );
}
