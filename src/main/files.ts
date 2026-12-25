import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Compares the files and not the addresses: Chromium and Node may write "d:", "[" or "~" differently. */
export function isPage(url: string | undefined, file: string): boolean {
  try {
    return fileURLToPath(url!).toLowerCase() === file.toLowerCase();
  } catch {
    return false;
  }
}

/** Also replaces the characters that turn the direction of text, because they can make "fdp.exe" look like "exe.pdf". */
export const safeName = (name: string) => basename(name).replace(/[<>:"/\\|?*\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|\p{Cc}/gu, '_') || 'download';

/** Adds the mark that browsers add, so that Windows and Office are careful with the file. Drives without NTFS cannot store it. */
export const markAsDownloaded = (file: string) => writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
