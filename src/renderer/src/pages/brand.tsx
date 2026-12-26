import { Plus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { brand, LOGOS } from '../data/brand';
import { useAccount } from '../lib/account';
import { call, useAction } from '../lib/api';
import { bytes } from '../lib/format';
import { go } from '../lib/route';
import { FileInput } from '../ui/file-input';
import { Button, Dialog, Field, FormError } from '../ui/kit';
import { useResource } from '../ui/resource';
import './brand.css';

/** Above every list of matches: the addresses in it may belong to criminals. */
export function MatchWarning() {
  return (
    <div className="warn-box">
      <TriangleAlert size={16} />
      <div>These pages can be dangerous, so the app shows their addresses only as text. To see a page without opening it, copy the address into the <button type="button" className="link go" onClick={() => go('url-scanner')}>URL Scanner</button>.</div>
    </div>
  );
}

const MOST = 10_000_000;
const CLOSE: [string, string][] = [['0.75', '75%, finds the most'], ['0.8', '80%'], ['0.85', '85%'], ['0.9', '90%'], ['0.95', '95%, only close copies']];

const read = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error('This file could not be read.'));
  reader.readAsDataURL(file);
});

export function AddLogo() {
  const [open, setOpen] = useState(false);
  const { query } = useResource(brand[1]);
  if (!query.data) return null;
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add logo</Button>{open && <LogoDialog onClose={() => setOpen(false)} />}</>;
}

function LogoDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const { key } = useResource(brand[1]);
  const [tag, setTag] = useState('');
  const [closeness, setCloseness] = useState('0.8');
  const [picture, setPicture] = useState('');
  const [problem, setProblem] = useState('');
  const save = useAction(
    () => call({ method: 'POST', path: `/accounts/${account.id}/${LOGOS}`, body: { tag: tag.trim(), image_data: picture, similarity_threshold: Number(closeness) } }),
    { success: 'Watched logo added', refresh: [key], onDone: onClose, needs: brand[1].needs, inline: true },
  );
  const choose = async (file?: File) => {
    setPicture('');
    setProblem('');
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) return setProblem('Choose a PNG or JPEG picture.');
    if (file.size > MOST) return setProblem(`Choose a picture of up to ${bytes(MOST)}.`);
    try {
      setPicture(await read(file));
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <Dialog title="Add logo" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!tag.trim() || !picture}>Add</Button></>}>
      <p className="muted">Cloudflare also searches the pictures that it has already seen. The first results can take a while.</p>
      <Field label="Name" hint="Only for you. Each one can be used once."><input value={tag} placeholder="My shop" autoComplete="off" onChange={(e) => setTag(e.target.value)} /></Field>
      <Field label="Picture" hint="PNG or JPEG. You may only watch logos that are yours."><FileInput accept=".png,.jpg,.jpeg" onChange={(e) => choose(e.target.files?.[0])} /></Field>
      {picture && <img className="brand-logo" src={picture} alt="The chosen logo" />}
      <Field label="Least similarity"><select value={closeness} onChange={(e) => setCloseness(e.target.value)}>{CLOSE.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></Field>
      <FormError error={problem || save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}
