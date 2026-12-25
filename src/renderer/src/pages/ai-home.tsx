import { isHosted } from '../lib/ai-catalog';
import { useKept } from '../lib/kept';
import type { RangeId } from '../lib/ranges';
import { go, useRoute } from '../lib/route';
import { RangePicker } from '../ui/figures';
import { Page, Segmented } from '../ui/kit';
import { Catalogue, Playground } from './ai';
import { OtherModel, OtherModels } from './ai-others';
import { AiUsage, USAGE_RANGES } from './ai-usage';

const PARTS: [id: string, label: string][] = [['', 'On Cloudflare'], ['others', 'Other providers'], ['usage', 'Usage']];

/** Workers AI: its models, those of other providers, and what is used. Names of models have a slash, so they are never taken for a part. */
export function WorkersAi() {
  const [, id = '', tab] = useRoute();
  const [range, setRange] = useKept<RangeId>(['ai-usage-range'], '30d');
  const part = PARTS.find(([p]) => p === id);
  if (!part) return isHosted(id) || !id.includes('/') ? <Playground key={id} name={id} tab={tab} /> : <OtherModel key={id} id={id} tab={tab} />;
  return (
    <Page title="Workers AI" sub="Find a model, try it, and see what it costs." part={id ? part[1] : undefined} actions={id === 'usage' && <RangePicker value={range} onChange={(next) => setRange(() => next)} options={USAGE_RANGES} />}>
      <Segmented label="Show" value={id} onChange={(next) => (next ? go('ai', next) : go('ai'))} options={PARTS} />
      {id === 'others' ? <OtherModels /> : id === 'usage' ? <AiUsage range={range} /> : <Catalogue />}
    </Page>
  );
}
