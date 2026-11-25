// A state store in a directory (Node only; export "./file-store"): one JSON file per deployment,
// <dir>/<deployment>.json = { version, deployment, saved, machines }. A write goes to a temporary
// file first and then replaces the file (a crash does not leave half a file). Writes of one
// deployment run one after the other.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StateStore, StoredStates } from './store.js';

/** The file of a deployment (the name is safe: encodeURIComponent). */
export const stateFileName = (deployment: string): string => `${encodeURIComponent(deployment)}.json`;

export class FileStateStore implements StateStore {
  private readonly queue = new Map<string, Promise<void>>();

  constructor(readonly dir: string) {}

  file(deployment: string): string {
    return join(this.dir, stateFileName(deployment));
  }

  async load(deployment: string): Promise<StoredStates | undefined> {
    await this.queue.get(deployment);
    let text: string;
    try {
      text = await readFile(this.file(deployment), 'utf8');
    } catch {
      return undefined;
    }
    try {
      const data = JSON.parse(text) as { machines?: StoredStates };
      return data.machines && typeof data.machines === 'object' ? data.machines : undefined;
    } catch (err) {
      console.warn(`states of ${deployment}: ${this.file(deployment)} is not JSON (${(err as Error).message}); the state machines start with their initial states`);
      return undefined;
    }
  }

  save(deployment: string, machines: StoredStates): Promise<void> {
    const text = `${JSON.stringify({ version: 1, deployment, saved: new Date().toISOString(), machines }, null, 1)}\n`;
    return this.run(deployment, async () => {
      await mkdir(this.dir, { recursive: true });
      const tmp = `${this.file(deployment)}.tmp`;
      await writeFile(tmp, text);
      await rename(tmp, this.file(deployment));
    });
  }

  remove(deployment: string): Promise<void> {
    return this.run(deployment, () => rm(this.file(deployment), { force: true }));
  }

  /** Runs the writes of one deployment in order; a failed write is logged and does not stop the next. */
  private run(deployment: string, work: () => Promise<void>): Promise<void> {
    const next = (this.queue.get(deployment) ?? Promise.resolve()).then(work).catch((err) => {
      console.warn(`states of ${deployment} not saved: ${(err as Error).message}`);
    });
    this.queue.set(deployment, next);
    return next;
  }
}
