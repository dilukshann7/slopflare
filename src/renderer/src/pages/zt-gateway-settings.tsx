import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, get, useAction } from '../lib/api';
import { num } from '../lib/format';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { certificateName, daysLeft, LOGGED, loggedOf, loggingBody, type Certificate, type Config, type Logged, type Logging, type LogKind } from '../lib/zt-gateway';
import { LOG_KINDS } from '../lib/zt-logs';
import { ask, Async, Badge, Button, Card, Field, Segmented, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { SwitchLine } from './access-parts';
import { ChangeDialog } from './compute-forms';
import { CERTIFICATES, configKey, Line, loggingKey, NEEDS, useConfig, useLogging, useSaveConfig } from './zt-gateway-parts';

/** What counts for all of Gateway: what it may look into, what people see, and what is written down. */
export function GatewaySettings() {
  const config = useConfig(), logging = useLogging();
  return (
    <div className="stack">
      <Async query={config} rows={8} needs={NEEDS}>{(c) => <Settings config={c} />}</Async>
      <Card title="What is written down"><Async query={logging} rows={3} needs={NEEDS}>{(l) => <Written logging={l} />}</Async></Card>
    </div>
  );
}

type Part = 'files' | 'page' | 'ttl' | null;
function Settings({ config: c }: { config: Config }) {
  const certificates = useResource(CERTIFICATES).query.data?.rows as Certificate[] | undefined, used = certificates?.find((x) => x.in_use) ?? certificates?.find((x) => x.id === c.certificate?.id), [open, setOpen] = useState<Part>(null);
  const save = useSaveConfig(c, 'Changes saved'), av = c.antivirus ?? {}, inspects = !!c.tls_decrypt?.enabled, all = c.inspection?.mode === 'dynamic', form = { config: c, onClose: () => setOpen(null) };
  const change = (part: Part, what: string) => <Button aria-label={`Change: ${what}`} onClick={() => setOpen(part)}><Pencil size={14} /> Change</Button>;
  const inspect = async (on: boolean) => {
    const left = used ? daysLeft(used) : NaN;
    if (on ? await ask({ title: 'Inspect HTTPS on every device?', typeToConfirm: 'inspect', action: 'Turn on', body: <div className="stack tight"><p>Gateway then opens the encryption of nearly all websites, looks inside, and closes it again with its own certificate.</p><p><b>Devices that do not have this certificate show a warning on almost every website, and many apps stop working.</b> {!certificates ? '' : !used ? 'No certificate is in use now. Make one and put it on your devices first.' : left < 0 ? 'The certificate in use has ended. Make a new one first.' : 'Put the certificate on all of your devices first.'}</p><p>Apps that only trust their own certificate break anyway. Add a policy with “Do not inspect” for them. In many countries you have to tell people that you look into their traffic.</p></div> })
      : await ask({ title: 'Stop inspecting HTTPS?', action: 'Turn off', body: 'Web policies, the virus scan and data loss prevention then see almost nothing, because nearly all websites are encrypted. What they block now opens again.' })) save.mutate({ tls_decrypt: { enabled: on } });
  };
  return (
    <div className="stack">
      <Card title="Looking into the traffic">
        <Line title={<>Inspect HTTPS {inspects ? <Badge status="active" label="On" /> : <Badge status="inactive" label="Off" />}</>} control={<Switch label="Inspect HTTPS" checked={inspects} disabled={save.isPending} onChange={inspect} />}>{inspects ? 'Gateway sees the full address, uploads and downloads. Each device needs the certificate for this.' : 'Gateway sees only the name of an encrypted website. Web policies, the virus scan and data loss prevention need more.'}</Line>
        <Line title="Certificate" control={<Button onClick={() => go('gateway', 'inspection')}>Certificates</Button>}>{!certificates ? 'The certificates could not be loaded.' : !used ? 'None is in use. Devices need one before you inspect HTTPS.' : `${certificateName(used)}, ${daysLeft(used) < 0 ? 'which has ended' : `valid for ${num(daysLeft(used))} more days`}.`}</Line>
        <Line title="Detect protocols" control={<Switch label="Detect protocols" checked={!!c.protocol_detection?.enabled} disabled={save.isPending} onChange={async (on) => { if (on || (await ask({ title: 'Stop detecting protocols?', body: `Network policies that look at the detected protocol, such as SSH, no longer fit.${all ? ' The inspection goes back to the usual ports.' : ''}`, action: 'Turn off' }))) save.mutate({ protocol_detection: { enabled: on }, ...(!on && all ? { inspection: { mode: 'static' } } : {}) }); }} />}>Gateway recognizes SSH and others by what they send, whatever port they use. Network policies can look at it.</Line>
        <Line title="Inspect on all ports" control={<Switch label="Inspect on all ports" checked={all} disabled={save.isPending || (!all && !c.protocol_detection?.enabled)} onChange={async (on) => { if (!on || (await ask({ title: 'Inspect on all ports?', body: 'Gateway then also opens encrypted connections of programs that use other ports than 443, such as mail or databases. Those that do not trust its certificate stop working.', action: 'Turn on' }))) save.mutate({ inspection: { mode: on ? 'dynamic' : 'static' } }); }} />}>{c.protocol_detection?.enabled ? 'Without this, Gateway only looks at websites on the usual ports 80 and 443.' : 'Needs “Detect protocols”.'}</Line>
        <Line title="Look for viruses" control={change('files', 'virus scan')}>{av.enabled_download_phase || av.enabled_upload_phase ? `In ${[av.enabled_download_phase && 'downloads', av.enabled_upload_phase && 'uploads'].filter(Boolean).join(' and ')}. Files that cannot be looked into, for example with a password, are ${av.fail_closed ? 'blocked' : 'let through'}.` : 'Off. Gateway does not look into files.'}{!inspects && (av.enabled_download_phase || av.enabled_upload_phase) ? ' It sees almost no files until you inspect HTTPS.' : ''}</Line>
        {c.sandbox?.enabled !== undefined && c.sandbox.enabled !== null && <Line title="Try unknown files in a sandbox">{c.sandbox.enabled ? `On. If a file cannot be tried, it is ${c.sandbox.fallback_action === 'block' ? 'blocked' : 'let through'}.` : 'Off.'} This belongs to an addon for Enterprise plans and is changed in Cloudflare.</Line>}
      </Card>
      <Card title="What policies do">
        <Line title="Page for blocked websites" control={change('page', 'page for blocked websites')}>{pageWords(c.block_page)}</Line>
        <Line title="Treat variants of an email address as one person" control={<Switch label="Treat variants of an email address as one person" checked={!!c.extended_email_matching?.enabled} disabled={save.isPending || c.extended_email_matching?.read_only} onChange={(on) => save.mutate({ extended_email_matching: { enabled: on } })} />}>A policy for ana@example.com then also counts for ana+shop@example.com and a.na@example.com, whatever it does.</Line>
        <Line title="Forget DNS answers after" control={change('ttl', 'how long DNS answers are kept')}>{c.max_ttl_secs ? `${minutes(c.max_ttl_secs)}, at the latest. Changes of your policies reach everybody within this time.` : 'As long as each domain says. A device can keep an answer for hours, also after you have blocked the domain.'}</Line>
      </Card>
      {open === 'files' && <FilesDialog {...form} />}
      {open === 'page' && <PageDialog {...form} />}
      {open === 'ttl' && <TtlDialog {...form} />}
    </div>
  );
}
const minutes = (s: number) => (s % 3600 === 0 ? (s === 3600 ? '1 hour' : `${num(s / 3600)} hours`) : s % 60 === 0 ? (s === 60 ? '1 minute' : `${num(s / 60)} minutes`) : `${num(s)} seconds`);

/* ---------- Windows ---------- */

interface FormProps { config: Config; onClose: () => void }
/** The settings stay as they were when the window opened. */
function useForm({ config, onClose }: FormProps) {
  const account = useAccount(), [c] = useState(config), save = useSaveConfig(c, '', { inline: true });
  return { c, send: (change: Row) => save.mutateAsync(change), base: { action: 'Save', success: 'Changes saved', refresh: [configKey(account.id)], needs: NEEDS, onClose } };
}

function FilesDialog(props: FormProps) {
  const { c, send, base } = useForm(props), was = c.antivirus ?? {}, note = (was.notification_settings ?? {}) as Row;
  const [down, setDown] = useState(!!was.enabled_download_phase), [up, setUp] = useState(!!was.enabled_upload_phase), [closed, setClosed] = useState(!!was.fail_closed), [tell, setTell] = useState(!!note.enabled), [text, setText] = useState<string>(note.msg ?? '');
  const change = { enabled_download_phase: down, enabled_upload_phase: up, fail_closed: closed, ...(tell || note.enabled ? { notification_settings: { ...note, enabled: tell, ...(text.trim() || note.msg ? { msg: text.trim() } : {}) } } : {}) }, same = () => down === !!was.enabled_download_phase && up === !!was.enabled_upload_phase && closed === !!was.fail_closed && tell === !!note.enabled && text.trim() === (note.msg ?? '');
  return (
    <ChangeDialog {...base} title="Look for viruses" same={same} send={() => send({ antivirus: change })} problem={() => (tell && text.length > 100 ? 'The notification can have up to 100 characters.' : null)}
      sure={async () => (!down && !up && (was.enabled_download_phase || was.enabled_upload_phase) ? ask({ title: 'Stop looking for viruses?', body: 'Files with viruses reach your devices, unless something on the device stops them.', action: 'Turn off' }) : closed && !was.fail_closed ? ask({ title: 'Block files that cannot be looked into?', body: 'People can no longer load archives and documents with a password, and very large files.', action: 'Save' }) : true)}>
      <SwitchLine title="In downloads" checked={down} onChange={setDown} />
      <SwitchLine title="In uploads" checked={up} onChange={setUp} />
      <SwitchLine title="Block what cannot be looked into" about="Files with a password, damaged files, and those that are too large." checked={closed} disabled={!down && !up} onChange={setClosed} />
      <SwitchLine title="Tell people on their device" about="The Cloudflare client shows a notification when a file is blocked. Needs an Enterprise plan." checked={tell} disabled={!down && !up} onChange={setTell} />
      {tell && <Field label="Notification (optional)"><input value={text} maxLength={100} placeholder="This file is dangerous and was blocked." onChange={(e) => setText(e.target.value)} /></Field>}
    </ChangeDialog>
  );
}

type Mode = '' | 'customized_block_page' | 'redirect_uri';
const modeOf = (p?: Row | null): Mode => (p?.mode === 'redirect_uri' || p?.mode === 'customized_block_page' ? p.mode : p?.enabled ? 'customized_block_page' : '');
const pageWords = (p?: Row | null) => ({ '': 'The page of Cloudflare, which only says that the website is blocked.', customized_block_page: `Your own page${p?.header_text ? `: “${p.header_text}”` : p?.name ? ` with the title “${p.name}”` : ''}.`, redirect_uri: `People go to ${p?.target_uri ?? 'another address'}.` })[modeOf(p)];
/** Light text on a dark colour, and the other way round. */
const inkOn = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#1b1c1e' : '#ffffff'; };
const isColor = (text: string) => /^#[\da-f]{6}$/i.test(text), isUrl = (text: string) => { try { return new URL(text).protocol === 'https:'; } catch { return false; } };

function PageDialog(props: FormProps) {
  const { c, send, base } = useForm(props), was = c.block_page ?? {}, [mode, setMode] = useState<Mode>(modeOf(was)), [f, setF] = useState({ name: was.name ?? '', header_text: was.header_text ?? '', footer_text: was.footer_text ?? '', logo_path: was.logo_path ?? '', background_color: was.background_color || '#ffffff', mailto_address: was.mailto_address ?? '', mailto_subject: was.mailto_subject ?? '', target_uri: was.target_uri ?? '' } as Record<string, string>), [context, setContext] = useState(!!was.include_context);
  const [start] = useState(JSON.stringify([mode, f, context])), set = (name: string) => (e: { target: { value: string } }) => setF({ ...f, [name]: e.target.value }), { target_uri, ...look } = f;
  const change: Row = mode === 'customized_block_page' ? { enabled: true, mode, ...Object.fromEntries(Object.entries(look).map(([k, v]) => [k, v.trim()])) } : mode === 'redirect_uri' ? { enabled: true, mode, target_uri: target_uri.trim(), include_context: context } : { enabled: false, mode: '' };
  const color = isColor(f.background_color) ? f.background_color : '#ffffff';
  return (
    <ChangeDialog {...base} wide title="Page for blocked websites" same={() => JSON.stringify([mode, f, context]) === start} send={() => send({ block_page: change })}
      problem={() => (mode === 'redirect_uri' ? (isUrl(target_uri.trim()) ? null : 'Enter the full address of your page, beginning with https://.') : mode !== 'customized_block_page' ? null : !isColor(f.background_color) ? 'Enter a colour as #rrggbb, such as #ffffff.' : f.logo_path.trim() && !isUrl(f.logo_path.trim()) ? 'The address of the logo has to begin with https://.' : f.mailto_address.trim() && !/^[^\s@]+@[^\s@]+$/.test(f.mailto_address.trim()) ? 'The address for questions is not an email address.' : null)}>
      <Field label="People see"><select value={mode} onChange={(e) => setMode(e.target.value as Mode)}><option value="">The page of Cloudflare</option><option value="customized_block_page">A page with your own text</option><option value="redirect_uri">A page on your own website</option></select></Field>
      {mode === 'customized_block_page' && (
        <>
          <div className="zg-page" style={{ background: color, color: inkOn(color) }}><small>{f.name || 'Your company'}</small><b>{f.header_text || 'This website is blocked'}</b><span>{f.footer_text || 'Your administrator has blocked it.'}</span>{f.mailto_address && <small>Questions: {f.mailto_address}</small>}</div>
          <div className="rule-fields">
            <Field label="Title"><input value={f.name} placeholder="Your company" onChange={set('name')} /></Field><Field label="Colour"><input value={f.background_color} spellCheck={false} onChange={set('background_color')} /></Field>
            <Field label="Headline"><input value={f.header_text} placeholder="This website is blocked" onChange={set('header_text')} /></Field><Field label="Text"><input value={f.footer_text} placeholder="Your administrator has blocked it." onChange={set('footer_text')} /></Field>
            <Field label="Address for questions (optional)"><input value={f.mailto_address} placeholder="support@example.com" spellCheck={false} onChange={set('mailto_address')} /></Field><Field label="Subject of those mails (optional)"><input value={f.mailto_subject} placeholder="Please open this website" onChange={set('mailto_subject')} /></Field>
            <Field label="Address of your logo (optional)"><input value={f.logo_path} placeholder="https://example.com/logo.png" spellCheck={false} onChange={set('logo_path')} /></Field>
          </div>
        </>
      )}
      {mode === 'redirect_uri' && <><Field label="Address of your page"><input value={target_uri} placeholder="https://intranet.example.com/blocked" spellCheck={false} onChange={set('target_uri')} /></Field><SwitchLine title="Tell the page what was blocked" about="The address then also has the website, the policy, the email address and the IP address of the person. Only do this with a page that belongs to you." checked={context} onChange={setContext} /></>}
      <p className="small muted">For DNS policies, it only shows where the policy says so. On encrypted websites, devices need the certificate to show it without a warning.</p>
    </ChangeDialog>
  );
}

function TtlDialog(props: FormProps) {
  const { c, send, base } = useForm(props), start = c.max_ttl_secs ? String(c.max_ttl_secs) : '', [value, setValue] = useState(start), options: [string, string][] = [['', 'As long as each domain says'], ...[60, 300, 900, 3600, 14400, 36000].map((s): [string, string] => [String(s), minutes(s)])];
  return <ChangeDialog {...base} title="Forget DNS answers after" same={() => value === start} send={() => send({ max_ttl_secs: value ? Number(value) : null })}><Field label="At the latest after" hint="A short time makes changes count sooner, and causes more lookups. A location can say something else."><select value={value} onChange={(e) => setValue(e.target.value)}>{(options.some(([id]) => id === start) ? options : [...options, [start, minutes(Number(start))] as [string, string]]).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field></ChangeDialog>;
}

/* ---------- What is written down ---------- */

function Written({ logging: l }: { logging: Logging }) {
  const account = useAccount(), path = `/accounts/${account.id}/gateway/logging`;
  const save = useAction(async (change: Parameters<typeof loggingBody>[1]) => {
    const now = (await get<Logging | null>(path)) ?? {}, seen = (x: Logging) => JSON.stringify([!!x.redact_pii, ...LOG_KINDS.map(([k]) => loggedOf(x, k))]);
    // All of it is replaced, so what somebody else has chosen meanwhile would be lost.
    if (seen(now) !== seen(l)) throw new Error('This was changed elsewhere after you opened it, so nothing was saved. It is loaded again, so look at it first.');
    await call({ method: 'PUT', path, body: loggingBody(now, change) });
  }, { success: 'Changes saved', refresh: [loggingKey(account.id)], needs: NEEDS });
  const choose = async (kind: LogKind, logged: Logged, name: string) => { if (logged !== loggedOf(l, kind) && (logged !== 'none' || (await ask({ title: `Write nothing down about ${name}?`, body: 'Then nobody can find out what was blocked, or why. What is there already stays until its time is over.', action: 'Turn off' })))) save.mutate({ kind, logged }); };
  const ABOUT: Record<LogKind, string> = { dns: 'The domains that devices look up.', http: 'The full address of every page that is inspected.', l4: 'The servers that devices connect to.' };
  return (
    <>
      {LOG_KINDS.map(([kind, name]) => <Line key={kind} title={name} control={<Segmented label={`Written down about ${name}`} value={loggedOf(l, kind)} onChange={(v) => choose(kind, v, name === 'DNS lookups' ? name : name.toLowerCase())} options={LOGGED} />}>{ABOUT[kind]}</Line>)}
      <Line title="Leave out who it was" control={<Switch label="Leave out who it was" checked={!!l.redact_pii} disabled={save.isPending} onChange={async (on) => { if (await ask(on ? { title: 'Leave out who it was?', body: 'New entries then have no email address, no device, no IP address and no full web address. Nobody can look them up later, also not after an attack.', action: 'Leave it out' } : { title: 'Write down who it was?', body: 'New entries then say which person looked up or opened what. In many countries you have to tell people about it.', action: 'Write it down' })) save.mutate({ hide: on }); }} />}>{l.redact_pii ? 'Entries have no names, devices or IP addresses.' : 'Entries say which person and device it was.'}</Line>
    </>
  );
}
