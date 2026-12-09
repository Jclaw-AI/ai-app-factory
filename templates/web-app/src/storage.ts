/**
 * Small typed wrapper around localStorage. Data stays on the device.
 * Every key is namespaced by app and schema version, so a later version can migrate or reset safely.
 */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function createStore<T>(app: string, name: string, version: number, fallback: T, backend?: KeyValueStore) {
  const key = `${app}:${name}:v${version}`;
  const kv = backend ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  return {
    key,
    load(): T {
      try {
        const raw = kv?.getItem(key);
        return raw == null ? fallback : (JSON.parse(raw) as T);
      } catch {
        return fallback;
      }
    },
    save(value: T): void {
      kv?.setItem(key, JSON.stringify(value));
    },
    clear(): void {
      kv?.removeItem(key);
    },
  };
}
