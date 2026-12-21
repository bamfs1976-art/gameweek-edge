import { ApiError } from './api.ts';

export interface Store {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
export interface Cached<T> { value: T; savedAt: number; stale: boolean }
export interface CacheOptions<T> {
  store: Store; now?: () => number; force?: boolean;
  /** Extra test a saved copy must pass to be reused without asking again. */
  fresh?: (value: T, savedAt: number, now: number) => boolean;
}

/** A saved copy while it is fresh, a new one when it is not, and the old one
    marked stale when the feed cannot be reached. Throws only with nothing to show. */
export async function loadCached<T>(key: string, ttl: number, fetcher: () => Promise<T>, o: CacheOptions<T>): Promise<Cached<T>> {
  const now = (o.now ?? Date.now)();
  let saved: { value: T; savedAt: number } | null = null;
  try {
    const raw = await o.store.getItem(key);
    if (raw) saved = JSON.parse(raw);
  } catch { /* unreadable copy: fetch a new one */ }
  const age = saved ? now - saved.savedAt : Infinity;
  if (saved && !o.force && age >= 0 && age < ttl && (!o.fresh || o.fresh(saved.value, saved.savedAt, now))) {
    return { ...saved, stale: false };
  }
  try {
    const value = await fetcher();
    try { await o.store.setItem(key, JSON.stringify({ value, savedAt: now })); } catch { /* full disk: still usable now */ }
    return { value, savedAt: now, stale: false };
  } catch (e) {
    /* "Not found" is an answer, not an outage, so an old copy must not hide it. */
    if (saved && !(e instanceof ApiError && e.kind === 'notfound')) return { ...saved, stale: true };
    throw e;
  }
}
