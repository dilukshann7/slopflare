/** Ciphers that Cloudflare recommends for each purpose. Those of TLS 1.3 are always there and cannot be chosen. */
const MODERN = ['ECDHE-ECDSA-AES128-GCM-SHA256', 'ECDHE-ECDSA-CHACHA20-POLY1305', 'ECDHE-RSA-AES128-GCM-SHA256', 'ECDHE-RSA-CHACHA20-POLY1305', 'ECDHE-ECDSA-AES256-GCM-SHA384', 'ECDHE-RSA-AES256-GCM-SHA384'];
export const CIPHER_SETS: [id: string, name: string, about: string, ciphers: string[]][] = [
  ['modern', 'Modern', 'the safest ones, which PCI DSS asks for too', MODERN],
  ['compatible', 'Compatible', 'for somewhat older browsers too', [...MODERN, 'ECDHE-ECDSA-AES128-SHA256', 'ECDHE-RSA-AES128-SHA256', 'ECDHE-ECDSA-AES256-SHA384', 'ECDHE-RSA-AES256-SHA384']],
  ['fips', 'FIPS 140-3', 'for authorities of the United States', ['AES128-GCM-SHA256', 'AES128-SHA', 'AES128-SHA256', 'AES256-SHA', 'AES256-SHA256', 'DES-CBC3-SHA', 'ECDHE-ECDSA-AES128-GCM-SHA256', 'ECDHE-ECDSA-AES128-SHA', 'ECDHE-ECDSA-AES128-SHA256', 'ECDHE-ECDSA-AES256-GCM-SHA384', 'ECDHE-ECDSA-AES256-SHA384', 'ECDHE-RSA-AES128-GCM-SHA256', 'ECDHE-RSA-AES128-SHA', 'ECDHE-RSA-AES128-SHA256', 'ECDHE-RSA-AES256-GCM-SHA384', 'ECDHE-RSA-AES256-SHA', 'ECDHE-RSA-AES256-SHA384']],
];
const key = (list: string[]) => list.filter((c) => !c.startsWith('AEAD-')).sort().join();
/** The set that has exactly these ciphers. */
export const setOf = (ciphers: string[]) => CIPHER_SETS.find(([, , , list]) => key(list) === key(ciphers));
export const cipherText = (ciphers: unknown) => (!Array.isArray(ciphers) || !ciphers.length ? 'All that Cloudflare knows' : (setOf(ciphers)?.[1] ?? `${ciphers.length} chosen ones`));
