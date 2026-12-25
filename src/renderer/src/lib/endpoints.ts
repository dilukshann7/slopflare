import type { Method } from '../../../shared/types';

export interface Endpoint {
  method: Method;
  path: string;
  summary: string;
  tag: string;
  query: string[];
  body: string;
}

export function parseEndpoints(rows: string[][]): Endpoint[] {
  return rows.map(([method, path, summary, tag, query = '', body = '']) => ({ method: method as Method, path, summary, tag, query: query ? query.split(',') : [], body }));
}

/** Endpoints with every word, those that have the most of them in their name first. */
export function search(endpoints: Endpoint[], text: string, max: number, method?: Method): { items: Endpoint[]; total: number } {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = endpoints.flatMap((e) => {
    const hay = `${e.method} ${e.path} ${e.summary} ${e.tag}`.toLowerCase(), name = e.summary.toLowerCase();
    return (!method || e.method === method) && words.every((w) => hay.includes(w)) ? [{ e, named: words.filter((w) => name.includes(w)).length }] : [];
  });
  return { items: hits.sort((a, b) => b.named - a.named).slice(0, max).map((h) => h.e), total: hits.length };
}

export const params = (path: string): string[] => [...new Set([...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]))];

export function fill(path: string, values: Record<string, string>): string {
  return path.replace(/\{([^}]+)\}/g, (_, name: string) => encodeURIComponent(values[name] ?? ''));
}
