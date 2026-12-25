/**
 * Makes a key pair and a certificate signing request (PKCS #10, RFC 2986) with WebCrypto, because
 * Cloudflare's API only signs and people should not need openssl. The private key is returned to the
 * caller and kept nowhere else.
 */
type Bytes = Uint8Array<ArrayBuffer>;

/** One DER value: its type, its length and its contents. */
export function der(tag: number, ...parts: ArrayLike<number>[]): Bytes {
  const size = parts.reduce((n, p) => n + p.length, 0);
  const length: number[] = [];
  if (size < 128) length.push(size);
  else {
    for (let n = size; n > 0; n = Math.floor(n / 256)) length.unshift(n % 256);
    length.unshift(0x80 | length.length);
  }
  const out = new Uint8Array(1 + length.length + size);
  out.set([tag, ...length]);
  let at = 1 + length.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const INTEGER = 0x02, BITS = 0x03, NULL = 0x05, ID = 0x06, UTF8 = 0x0c, SEQUENCE = 0x30, SET = 0x31, ATTRIBUTES = 0xa0;

/** A positive number: without zeros in front, except the one that keeps it from looking negative. */
function integer(bytes: Uint8Array): Bytes {
  let from = 0;
  while (from < bytes.length - 1 && bytes[from] === 0) from++;
  const rest = bytes.subarray(from);
  return der(INTEGER, rest[0] & 0x80 ? [0] : [], rest);
}
/** WebCrypto returns the two numbers of an ECDSA signature one after the other. Certificates need them as a DER sequence. */
export const signatureToDer = (raw: Uint8Array) => der(SEQUENCE, integer(raw.subarray(0, raw.length / 2)), integer(raw.subarray(raw.length / 2)));

const COMMON_NAME = der(ID, [0x55, 0x04, 0x03]);
const KINDS = {
  ecc: { make: { name: 'ECDSA', namedCurve: 'P-256' }, sign: { name: 'ECDSA', hash: 'SHA-256' }, signedWith: der(SEQUENCE, der(ID, [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])) },
  rsa: { make: { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, sign: { name: 'RSASSA-PKCS1-v1_5' }, signedWith: der(SEQUENCE, der(ID, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]), der(NULL)) },
};
export type KeyKind = keyof typeof KINDS;

const pem = (label: string, bytes: Uint8Array) => `-----BEGIN ${label}-----\n${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;

/** `name` becomes the common name, which may have 64 characters at most. */
export async function createRequest(name: string, kind: KeyKind): Promise<{ csr: string; privateKey: string }> {
  const { make, sign, signedWith } = KINDS[kind];
  const text = new TextEncoder().encode([...name].slice(0, 64).join(''));
  const pair = (await crypto.subtle.generateKey(make, true, ['sign', 'verify'])) as CryptoKeyPair;
  const info = der(
    SEQUENCE,
    der(INTEGER, [0]),
    der(SEQUENCE, der(SET, der(SEQUENCE, COMMON_NAME, der(UTF8, text)))),
    new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)),
    der(ATTRIBUTES),
  );
  const raw = new Uint8Array(await crypto.subtle.sign(sign, pair.privateKey, info));
  const request = der(SEQUENCE, info, signedWith, der(BITS, [0], kind === 'ecc' ? signatureToDer(raw) : raw));
  return { csr: pem('CERTIFICATE REQUEST', request), privateKey: pem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))) };
}
