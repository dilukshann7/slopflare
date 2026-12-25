import { app, safeStorage } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

interface Stored {
  token: string;
  expiresOn?: string;
}

/**
 * Holds the API token in the main process. On disk it is encrypted with a key that Windows
 * ties to the signed-in user (DPAPI). If the OS cannot encrypt, nothing is written.
 */
export class Vault {
  private current: Stored | null = null;
  private persisted = false;
  readonly file = join(app.getPath('userData'), 'credentials.bin');

  async load() {
    try {
      if (!safeStorage.isEncryptionAvailable()) return;
      this.current = JSON.parse(safeStorage.decryptString(await readFile(this.file)));
      this.persisted = true;
    } catch {
      // Missing, or encrypted for another Windows user: start disconnected.
      this.current = null;
    }
  }

  get token() {
    return this.current?.token ?? null;
  }

  async save(value: Stored) {
    this.current = value;
    this.persisted = await this.write(value).then(() => true, () => false);
    // The token now lasts for this session only, and an older one must not come back at the next start.
    if (!this.persisted) await this.erase().catch(() => {});
  }

  private async write(value: Stored) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows cannot encrypt the token');
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, safeStorage.encryptString(JSON.stringify(value)));
  }

  /** A file that cannot be deleted is emptied, which removes the token just as well. */
  private erase() {
    return rm(this.file, { force: true }).catch(() => writeFile(this.file, ''));
  }

  /** Forgets the token in any case. Rejects if it is still on disk. */
  async clear() {
    this.current = null;
    this.persisted = false;
    await this.erase();
  }

  status() {
    return {
      connected: this.current !== null,
      hint: this.current?.token.slice(-4),
      expiresOn: this.current?.expiresOn,
      persisted: this.persisted,
    };
  }
}
