/** Who gets an email about new certificates for a domain. */
export interface Alerting {
  enabled?: boolean;
  emails?: string[];
}

export function readEmails(text: string): string[] {
  const list = [...new Set(text.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean))];
  const wrong = list.find((s) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(s));
  if (wrong) throw new Error(`“${wrong}” is not an email address.`);
  if (list.length > 100) throw new Error('Cloudflare takes up to 100 addresses.');
  if (!list.length) throw new Error('Enter at least one address. Otherwise nobody gets the alerts.');
  return list;
}
