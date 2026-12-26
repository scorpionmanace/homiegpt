import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface Entry<T> {
  saved_at: number;
  value: T;
}

/** A small JSON file cache. Suits one instance; see docs/architecture.md. */
export class FileStore {
  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {}

  private path(key: string) {
    return join(this.dir, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
  }

  async get<T>(key: string, maxAgeMs = Infinity): Promise<T | null> {
    try {
      const entry = JSON.parse(await readFile(this.path(key), 'utf8')) as Entry<T>;
      return this.now() - entry.saved_at <= maxAgeMs ? entry.value : null;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const path = this.path(key);
    const temp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(temp, JSON.stringify({ saved_at: this.now(), value } satisfies Entry<T>));
    await rename(temp, path);
  }

  /** Deletes entries older than `maxAgeMs`, so a public server can't fill its disk. */
  async prune(maxAgeMs: number): Promise<void> {
    for (const name of await readdir(this.dir).catch(() => [])) {
      const path = join(this.dir, name);
      const info = await stat(path).catch(() => null);
      if (info?.isFile() && this.now() - info.mtimeMs > maxAgeMs) await rm(path, { force: true });
    }
  }
}

export const HOUR = 3_600_000;
