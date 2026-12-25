import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { call, useAction } from '../lib/api';
import { createRequest } from '../lib/csr';
import { createBody, type Field, type Form, type Resource, type Row } from '../lib/resource';
import type { Zone } from '../lib/types';
import { Button } from '../ui/kit';
import { FormDialog, ResourceCard, RevealDialog, useResource, type Revealed } from '../ui/resource';

const own = (form: Form) => form.key === 'own';
const KEY: Field = { path: 'key', label: 'Private key', type: 'select', options: [['new', 'Make one for me'], ['own', 'I have a signing request']], value: 'new', hint: 'A new key is made on this computer and never sent to Cloudflare.' };
/** A client certificate gets its name from the signing request, so a new one has to ask. */
const NAME: Field = { path: 'name', label: 'Name', placeholder: 'Warehouse scanner 1', when: (form) => !own(form) };

export const certificateFields = (def: Resource) => [KEY, ...(def.id === 'client' ? [NAME] : []), ...def.fields!.map((f) => (f.path === 'csr' ? { ...f, when: own } : f))];

/** Sends the request for a certificate, with a new key pair if the person has none. Returns what to show once: the private key exists nowhere else. */
export async function issue(def: Resource, form: Form, send: (body: Row) => Promise<Row | null | undefined>): Promise<Revealed[]> {
  const body = createBody(def.fields!.filter((f) => f.path !== 'csr' || own(form)), form);
  const name = String((def.id === 'client' ? form.name : body.hostnames[0]) ?? '').trim();
  const pair = own(form) ? undefined : await createRequest(name, body.request_type === 'origin-ecc' ? 'ecc' : 'rsa');
  const made = await send(pair ? { ...body, csr: pair.csr } : body);
  const file = pair ? name.replace(/^\*\./, '') : 'certificate';
  const values: Revealed[] = [['Certificate', String(made?.certificate ?? ''), `${file}.pem`], ['Private key', pair?.privateKey ?? '', `${file}.key`]];
  return values.filter(([, value]) => value);
}

/** A list of origin or client certificates, where the app can make the private key. Cloudflare's API only signs. */
export function CertificateList({ def, zone }: { def: Resource; zone: Zone }) {
  const { key, resolve } = useResource(def, zone);
  /** Each window is another one, because an answer can arrive after its window was closed. */
  const [open, setOpen] = useState<object | null>(null);
  const showing = useRef(open);
  showing.current = open;
  const [made, setMade] = useState<Revealed[]>([]);
  // Returns nothing, because results of an action are kept for a while.
  const create = useAction(async ({ form }: { form: Form; window: object }) => setMade(await issue(def, form, async (body) => (await call<Row>({ method: 'POST', path: resolve(def.path), body })).result)), { success: 'Certificate added', refresh: [key], needs: def.needs, inline: ({ window }) => showing.current === window, onDone: ({ window }) => setOpen((now) => (now === window ? null : now)) });
  return (
    <>
      <ResourceCard def={{ ...def, create: undefined }} zone={zone} toolbar={<Button kind="primary" onClick={() => setOpen({})}><Plus size={15} /> Add certificate</Button>} />
      {open && <FormDialog title="Add certificate" action="Add" mode="create" json={false} fields={certificateFields(def)} body={(form) => form} send={(form) => create.mutateAsync({ form: form as Form, window: open })} onClose={() => setOpen(null)} />}
      {!!made.length && <RevealDialog title={made.length > 1 ? 'Save the certificate and its private key' : 'Certificate added'} values={made} onClose={() => setMade([])} />}
    </>
  );
}
