import type { Row } from '../../src/renderer/src/lib/resource';

export const TOKEN: string;
export const OTHER_TOKEN: string;
export function startMock(options?: { port?: number }): Promise<{ base: string; db: Row; log: Row[]; close: () => void }>;
