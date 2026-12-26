/** What can be entered, and what it means if that is not clear. */
export type Suggestion = string | [value: string, about: string];

/** More than anybody reads. Typing makes the list shorter. */
export const MOST = 80;
export const valueOf = (s: Suggestion) => (typeof s === 'string' ? s : s[0]);
export const aboutOf = (s: Suggestion) => (typeof s === 'string' ? undefined : s[1]);

/** Those that begin with the text come first. Without a text, all of them. */
export function matching(options: Suggestion[], text: string): Suggestion[] {
  const words = text.trim().toLowerCase();
  if (!words) return options;
  const fits = options.filter((s) => valueOf(s).toLowerCase().includes(words) || aboutOf(s)?.toLowerCase().includes(words));
  const begins = (s: Suggestion) => valueOf(s).toLowerCase().startsWith(words);
  return [...fits.filter(begins), ...fits.filter((s) => !begins(s))];
}
