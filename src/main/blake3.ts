/**
 * BLAKE3 in its plain hash mode, as the reference implementation describes it: https://github.com/BLAKE3-team/BLAKE3-specs
 * Cloudflare Pages names files by this hash, and neither Node nor Electron has it.
 */
const IV = Uint32Array.of(0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19);
const PERMUTATION = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const CHUNK = 1024;
const BLOCK = 64;
const CHUNK_START = 1, CHUNK_END = 2, PARENT = 4, ROOT = 8;

/** Which message word each of the seven rounds takes at each place. */
const SCHEDULE = Uint8Array.from(Array.from({ length: 6 }).reduce<number[][]>((rounds) => [...rounds, PERMUTATION.map((i) => rounds.at(-1)![i])], [PERMUTATION.map((_, i) => i)]).flat());

const state = new Int32Array(16);

function mix(a: number, b: number, c: number, d: number, x: number, y: number) {
  let va = state[a], vb = state[b], vc = state[c], vd = state[d];
  va = (va + vb + x) | 0;
  vd ^= va;
  vd = (vd >>> 16) | (vd << 16);
  vc = (vc + vd) | 0;
  vb ^= vc;
  vb = (vb >>> 12) | (vb << 20);
  va = (va + vb + y) | 0;
  vd ^= va;
  vd = (vd >>> 8) | (vd << 24);
  vc = (vc + vd) | 0;
  vb ^= vc;
  vb = (vb >>> 7) | (vb << 25);
  state[a] = va;
  state[b] = vb;
  state[c] = vc;
  state[d] = vd;
}

/** Mixes 16 message words from `at` on into the chaining value `cv`. */
function compress(cv: Uint32Array, m: Uint32Array, at: number, counter: number, length: number, flags: number) {
  for (let i = 0; i < 8; i++) state[i] = cv[i];
  for (let i = 0; i < 4; i++) state[i + 8] = IV[i];
  state[12] = counter;
  state[13] = counter / 2 ** 32;
  state[14] = length;
  state[15] = flags;
  for (let s = 0; s < 112; s += 16) {
    mix(0, 4, 8, 12, m[at + SCHEDULE[s]], m[at + SCHEDULE[s + 1]]);
    mix(1, 5, 9, 13, m[at + SCHEDULE[s + 2]], m[at + SCHEDULE[s + 3]]);
    mix(2, 6, 10, 14, m[at + SCHEDULE[s + 4]], m[at + SCHEDULE[s + 5]]);
    mix(3, 7, 11, 15, m[at + SCHEDULE[s + 6]], m[at + SCHEDULE[s + 7]]);
    mix(0, 5, 10, 15, m[at + SCHEDULE[s + 8]], m[at + SCHEDULE[s + 9]]);
    mix(1, 6, 11, 12, m[at + SCHEDULE[s + 10]], m[at + SCHEDULE[s + 11]]);
    mix(2, 7, 8, 13, m[at + SCHEDULE[s + 12]], m[at + SCHEDULE[s + 13]]);
    mix(3, 4, 9, 14, m[at + SCHEDULE[s + 14]], m[at + SCHEDULE[s + 15]]);
  }
  for (let i = 0; i < 8; i++) cv[i] = state[i] ^ state[i + 8];
}

/** The first 32 bytes of the hash, as hexadecimal text. */
export function blake3(input: Uint8Array): string {
  const block = new Uint32Array(BLOCK / 4);
  const bytes = new Uint8Array(block.buffer);
  // Whole blocks are read in place if they are aligned. Windows only runs on little-endian processors, which is the order that BLAKE3 uses.
  const words = input.byteOffset % 4 ? null : new Uint32Array(input.buffer, input.byteOffset, input.length >> 2);
  const parent = new Uint32Array(16);
  const chunks = Math.max(1, Math.ceil(input.length / CHUNK));
  /** Finished subtrees, the largest first. */
  const stack: Uint32Array[] = [];
  const join = (left: Uint32Array, right: Uint32Array, flags = 0) => {
    parent.set(left);
    parent.set(right, 8);
    const cv = IV.slice();
    compress(cv, parent, 0, 0, BLOCK, PARENT | flags);
    return cv;
  };

  for (let n = 0; ; n++) {
    const end = Math.min((n + 1) * CHUNK, input.length);
    let cv: Uint32Array = IV.slice();
    let flags = CHUNK_START;
    for (let at = n * CHUNK; ; at += BLOCK) {
      const last = at + BLOCK >= end;
      if (last) flags |= CHUNK_END | (chunks === 1 ? ROOT : 0);
      if (words && at + BLOCK <= end) {
        compress(cv, words, at / 4, n, BLOCK, flags);
      } else {
        bytes.fill(0);
        bytes.set(input.subarray(at, Math.min(end, at + BLOCK)));
        compress(cv, block, 0, n, Math.min(BLOCK, end - at), flags);
      }
      if (last) break;
      flags = 0;
    }
    if (n === chunks - 1) {
      while (stack.length) cv = join(stack.pop()!, cv, stack.length ? 0 : ROOT);
      return Buffer.from(cv.buffer).toString('hex');
    }
    // Two subtrees of the same size become one: as many as the number of finished chunks can be halved.
    for (let done = n + 1; done % 2 === 0; done /= 2) cv = join(stack.pop()!, cv);
    stack.push(cv);
  }
}
