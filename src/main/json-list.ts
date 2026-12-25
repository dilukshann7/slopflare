const QUOTE = 34, BACKSLASH = 92, OPEN = 123, CLOSE = 125, FIRST = 91, LAST = 93, COMMA = 44;
const isSpace = (byte: number) => byte === 32 || byte === 10 || byte === 13 || byte === 9;

/** What is wrong with a file, in words for the person who chose it. */
export class FileProblem extends Error {}

const NO_LIST = 'This file is not a list of keys and values. It has to look like [{"key": "…", "value": "…"}].';

/** Reads the objects of a JSON list one after the other, so that the file is never in memory as a whole. */
export async function* objectsIn(parts: AsyncIterable<Buffer>, most: number): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  /** The parts of an object that began in an earlier part of the file. */
  let held: Buffer[] = [], size = 0;
  let depth = 0, text = false, escaped = false;
  /** What may come between the objects. */
  let next: 'list' | 'first' | 'object' | 'comma' | 'nothing' = 'list';
  let start = true;
  for await (let part of parts) {
    if (start && part.length > 2) {
      if ((part[0] === 0xff && part[1] === 0xfe) || (part[0] === 0xfe && part[1] === 0xff)) throw new FileProblem('This file is saved as UTF-16. Save it as UTF-8 and choose it again.');
      if (part[0] === 0xef && part[1] === 0xbb && part[2] === 0xbf) part = part.subarray(3);
      start = false;
    }
    let from = 0;
    for (let i = 0; i < part.length; i++) {
      const byte = part[i];
      if (depth) {
        if (text) {
          if (escaped) escaped = false;
          else if (byte === BACKSLASH) escaped = true;
          else if (byte === QUOTE) text = false;
        } else if (byte === QUOTE) text = true;
        else if (byte === OPEN || byte === FIRST) depth++;
        else if ((byte === CLOSE || byte === LAST) && !--depth) {
          held.push(part.subarray(from, i + 1));
          const bytes = held.length === 1 ? held[0] : Buffer.concat(held);
          held = [];
          size = 0;
          next = 'comma';
          let object: string;
          try {
            object = decoder.decode(bytes);
          } catch {
            throw new FileProblem('This file has characters that are not UTF-8. Save it as UTF-8 and choose it again.');
          }
          yield object;
        }
        continue;
      }
      if (isSpace(byte)) continue;
      if (next === 'list' && byte === FIRST) next = 'first';
      else if ((next === 'first' || next === 'object') && byte === OPEN) {
        depth = 1;
        from = i;
      } else if (next === 'comma' && byte === COMMA) next = 'object';
      else if ((next === 'first' || next === 'comma') && byte === LAST) next = 'nothing';
      else throw new FileProblem(NO_LIST);
    }
    if (!depth) continue;
    // Copied, because the reader may use its memory again for the next part.
    held.push(Buffer.from(part.subarray(from)));
    size += part.length - from;
    if (size > most) throw new FileProblem('One of the pairs is larger than Cloudflare takes at once.');
  }
  if (next === 'list') throw new FileProblem('This file is empty.');
  if (next !== 'nothing') throw new FileProblem('This file ends in the middle. It may be only a part of the original.');
}
