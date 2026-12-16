import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';

export interface StorageProvider {
  readonly name: string;
  save(key: string, buffer: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

export class LocalStorageProvider implements StorageProvider {
  public readonly name = 'local';
  private readonly baseDir: string;

  constructor(baseDir = env.STORAGE_LOCAL_DIR) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(key: string): string {
    const resolved = path.resolve(this.baseDir, key);
    if (!resolved.startsWith(this.baseDir + path.sep) && resolved !== this.baseDir) {
      throw new Error('Invalid storage key');
    }
    return resolved;
  }

  async save(key: string, buffer: Buffer): Promise<void> {
    const target = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buffer);
  }

  async read(key: string): Promise<Buffer> {
    const target = this.resolveSafePath(key);
    return fs.readFile(target);
  }

  async delete(key: string): Promise<void> {
    const target = this.resolveSafePath(key);
    await fs.rm(target, { force: true });
  }
}

export const storageProvider: StorageProvider = new LocalStorageProvider();
