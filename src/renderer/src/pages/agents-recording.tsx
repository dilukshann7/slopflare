import { ArrowUpRight } from 'lucide-react';
import { useState } from 'react';
import { keptHere, shareOf, tracingBody, type Tracing } from '../lib/agents';
import { useAccount } from '../lib/account';
import { bridge, call, enc, useAction } from '../lib/api';
import { ask, Async, Button, Card, CopyButton, Empty, Segmented, Switch } from '../ui/kit';
import { configKey, GUIDE, Hint, loadConfig, SETTINGS, useTracing, WRITE } from './agents-parts';
import './ai.css';

const BINDING = `"otlp": {
  "binding": "OTLP"
}`;
const CODE: Record<string, [label: string, code: string]> = {
  think: ['Think', `import { Think } from '@cloudflare/think';

export class MyAgent extends Think {
  tracing = { exporter: this.env.OTLP };
}`],
  ai: ['AI SDK', `import * as ai from 'ai';
import { Agent } from 'agents';
import { wrapAISDK } from 'agents/observability/ai';

export class MyAgent extends Agent {
  tracing = { exporter: this.env.OTLP, agentName: 'my-agent' };

  async answer(prompt) {
    const { generateText } = wrapAISDK(ai, { tracing: this.tracing });
    return (await generateText({ model, prompt })).text;
  }
}`],
  names: ['Without texts', `// Next to the exporter. Then only names, times and tokens are recorded.
tracing = { exporter: this.env.OTLP, content: false };`],
};

export function AgentRecording() {
  const { config, names, dataset, now, on } = useTracing(), [kind, setKind] = useState('think');
  const query = config.data === undefined ? config : { ...names, data: names.data && { ready: true } };
  return (
    <div className="stack">
      <Async query={query} bare rows={4} needs={`${WRITE} Read`}>{() => dataset ? <Switches dataset={dataset} now={now} on={!!on} /> : (
        <Card><Empty title="Only the dashboard can change this" action={<Button onClick={() => bridge.openExternal(SETTINGS)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>Cloudflare does not say which of its settings belongs to agents, so the app leaves it alone.</Empty></Card>
      )}</Async>
      <Card title="Connect an agent" actions={<Button onClick={() => bridge.openExternal(GUIDE)}><ArrowUpRight size={14} /> Read the guide</Button>} pad>
        <div className="stack">
          <p className="muted">An agent has to send what it does. First give its Worker this binding, in the file wrangler.jsonc:</p>
          <Code text={BINDING} label="wrangler.jsonc" />
          <div className="row wrap between"><p className="muted">Then hand the binding to the framework of the agent, and deploy:</p><Segmented label="Framework" value={kind} onChange={setKind} options={Object.entries(CODE).map(([id, [label]]) => [id, label])} /></div>
          <Code text={CODE[kind][1]} label="JavaScript" />
        </div>
      </Card>
    </div>
  );
}
const Code = ({ text, label }: { text: string; label: string }) => <div className="ai-code"><header><span>{label}</span><CopyButton text={text} label="Copy code" /></header><pre>{text}</pre></div>;

const SHARES: [string, string][] = [['100', 'All'], ['50', 'Half of them'], ['10', '10%'], ['1', '1%']];

function Switches({ dataset, now, on }: { dataset: string; now?: Tracing; on: boolean }) {
  const account = useAccount(), key = configKey(account.id), share = String(shareOf(now));
  const save = useAction(async (change: Partial<Tracing>) => {
    // The whole setting is replaced, so it is read again right before.
    const fresh = (await loadConfig(account.id)).find((d) => d.dataset === dataset);
    if (JSON.stringify(fresh) !== JSON.stringify(now)) throw new Error('This setting was changed elsewhere, so nothing was saved. It is loaded again, so look at it first.');
    await call({ method: 'PUT', path: `/accounts/${account.id}/observability/config/datasets/${enc(dataset)}`, body: tracingBody(fresh, change) });
  }, { success: (c) => ('enabled' in c ? (c.enabled ? 'Cloudflare records your agents now' : 'Cloudflare no longer records your agents') : 'Share saved'), refresh: [key], needs: WRITE });
  const turn = async (to: boolean) => {
    const yes = await ask(to ? { title: 'Record what your agents do?', safe: true, action: 'Turn on', body: <div className="stack tight"><p>Cloudflare keeps the runs of agents that send them, for 7 days. That includes what people wrote to them and what they answered, unless their code leaves it out.</p><p>Everybody who may see logs in this account can read it. It counts towards the data for logs and traces: Workers Free includes 0.5 GB a day, Workers Paid 50 GB a month, and each GB after that costs $0.25. Storing costs extra from about 43 GB a month on.</p></div> }
      : { title: 'Stop recording your agents?', action: 'Turn off', body: 'New runs no longer appear here. What is already recorded stays until its 7 days are over.' });
    if (yes) save.mutate({ enabled: to });
  };
  return (
    <>
      <Card>
        <div className="setting"><div className="grow"><h3>Record what agents do</h3><p>{on ? 'Cloudflare keeps the runs of all agents that send them, for 7 days.' : 'Off. Agents that try to send something are turned away.'}</p></div><Switch label="Record what agents do" checked={on} disabled={save.isPending} onChange={turn} /></div>
        {on && <div className="setting"><div className="grow"><h3>How many runs are kept</h3><p>Fewer save data if your agents are busy. The rest is not recorded at all.</p></div><select aria-label="How many runs are kept" value={share} disabled={save.isPending} onChange={(e) => save.mutate({ head_sampling_rate: Number(e.target.value) / 100 })}>{[...SHARES, ...(SHARES.some(([id]) => id === share) ? [] : [[share, `${share}%`]])].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div>}
      </Card>
      {on && !keptHere(now) && <Hint>The runs go only to a destination of yours, so nothing appears here. <button type="button" className="link go" onClick={() => bridge.openExternal(SETTINGS)}>Change that in Cloudflare</button></Hint>}
      {on && !!now?.overrides?.length && <p className="small muted">Some Workers have a setting of their own, which counts more. They stay as they are.</p>}
    </>
  );
}
