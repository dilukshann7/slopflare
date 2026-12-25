import { facts, type Model } from './ai.ts';
import type { Row } from './resource.ts';

export interface FineTune {
  id: string;
  name: string;
  model: string;
  description?: string;
  created?: string;
}

/** The schema promises an object, the documentation shows a list inside a list. */
export function readFineTunes(answer: unknown): FineTune[] {
  const rows = (Array.isArray(answer) ? answer.flat() : [answer]) as Row[];
  return rows.filter((r) => typeof r?.id === 'string').map((r) => ({ id: r.id, name: r.name || r.id, model: r.model ?? '', description: r.description || undefined, created: r.created_at }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Cloudflare allows this many in an account. */
export const MOST_FINE_TUNES = 100;

export interface NewFineTune {
  name: string;
  model: string;
  description: string;
}

/** What is wrong with the form. Cloudflare names no rules for the name, so only what cannot work is refused. */
export function fineTuneProblem({ name, model }: NewFineTune, existing: FineTune[]): string | undefined {
  const wanted = name.trim();
  if (!wanted) return 'Enter a name.';
  if (/[\s/?#\\]/.test(wanted)) return 'Use a name without spaces and slashes, because programs use it to find the model.';
  if (/^cf-public-/i.test(wanted)) return 'Names that start with cf-public- are reserved for Cloudflare.';
  if (existing.some((f) => f.name.toLowerCase() === wanted.toLowerCase())) return `There is already a fine-tuned model called ${wanted}.`;
  if (!model) return 'Choose the model that it was trained for.';
  if (existing.length >= MOST_FINE_TUNES) return `An account can have ${MOST_FINE_TUNES} fine-tuned models. Delete one first.`;
  return undefined;
}

/** Models that take an adapter. */
export const baseModels = (models: Model[]) => models.filter((m) => facts(m).features.includes('LoRA')).map((m) => m.name).sort();

export type AssetName = 'adapter_config.json' | 'adapter_model.safetensors';
export const ASSETS: { name: AssetName; ending: string; limit: number; about: string }[] = [
  { name: 'adapter_config.json', ending: 'json', limit: 1e6, about: 'Its settings. The file has to contain model_type with mistral, gemma or llama.' },
  { name: 'adapter_model.safetensors', ending: 'safetensors', limit: 300e6, about: 'What was trained, up to 300 MB. The rank can be up to 32.' },
];

export function assetProblem(asset: (typeof ASSETS)[number], file: { name: string; size: number }): string | undefined {
  if (file.name !== asset.name) return `Choose the file that is called ${asset.name}. You chose ${file.name}.`;
  if (!file.size) return `The file ${file.name} is empty.`;
  if (file.size >= asset.limit) return `The file ${file.name} is too large. It has to be smaller than ${asset.limit / 1e6} MB.`;
  return undefined;
}
