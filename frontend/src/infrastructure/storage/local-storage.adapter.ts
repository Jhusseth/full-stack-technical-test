import type { StoragePort } from '../../application/ports/storage.port';

/** Envoltorio seguro de localStorage: si el navegador lo bloquea, usa memoria. */
export class LocalStorageAdapter implements StoragePort {
  private readonly memory = new Map<string, string>();

  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return this.memory.get(key) ?? null;
    }
  }

  setItem(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      this.memory.set(key, value);
    }
  }

  removeItem(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      this.memory.delete(key);
    }
  }
}
