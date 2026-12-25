import type { IncomingMessage, ServerResponse } from 'node:http';

export interface Trouble {
  status?: number;
  code?: string;
  message?: string;
  cut?: boolean;
  after?: boolean;
}
export interface S3Mock {
  uploads: Map<string, { key: string; type?: string; parts: Map<number, Buffer>; started: string }>;
  types: Map<string, string>;
  encodings: Map<string, string>;
  made: number;
  page: number;
  least: number;
  tokens: () => [token: string, id: string][];
  objects: Map<string, Buffer | string>;
  trouble: (request: { op: string; bucket: string; key?: string; part: number; id?: string; req: IncomingMessage }) => Trouble | 'cut' | undefined;
  handle: (req: IncomingMessage, raw: Buffer, res: ServerResponse) => void;
}
export function createS3(options: { tokens: S3Mock['tokens']; objects: Map<string, Buffer | string>; trouble?: S3Mock['trouble'] }): S3Mock;
export function storedAs(objects: Map<string, Buffer | string>, key: string): string;
export function store(objects: Map<string, Buffer | string>, key: string, data: Buffer | string): void;
export function list(objects: Map<string, Buffer | string>, prefix?: string, flat?: boolean): { keys: string[]; folders: string[] };
export function etagOf(data: Buffer | string): string;
