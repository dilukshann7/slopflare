import type { Row } from './resource.ts';

const endingOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

/** The endings of the files that Cloudflare can read, without their dot. */
export const endings = (supported: unknown): string[] =>
  [...new Set((Array.isArray(supported) ? (supported as Row[]) : []).map((f) => String(f?.extension ?? '').replace(/^\./, '').toLowerCase()).filter((e) => /^[a-z0-9]+$/.test(e)))].sort();

const PICTURE = new Set(['jpeg', 'jpg', 'png', 'webp', 'svg', 'gif', 'bmp']);
/** Pictures are described by AI models, which counts as use of Workers AI. */
export const isPicture = (name: string) => PICTURE.has(endingOf(name));

export interface Converted {
  text?: string;
  /** How long the text is for an AI model. */
  tokens?: number;
  error?: string;
}

/** One file can fail although the request worked. */
export function readConverted(answer: unknown): Converted {
  const row = (Array.isArray(answer) ? answer[0] : answer) as Row | undefined;
  if (row?.format === 'error' || typeof row?.data !== 'string') return { error: (typeof row?.error === 'string' && row.error) || 'Cloudflare sent no text for this file.' };
  const tokens = Number(row.tokens);
  return { text: row.data, tokens: tokens > 0 ? tokens : undefined };
}

/** The name for the text, without an ending. */
export const textName = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name) || 'text';
