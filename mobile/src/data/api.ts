export type ApiErrorKind = 'notfound' | 'offline' | 'server';
export class ApiError extends Error {
  kind: ApiErrorKind;
  constructor(kind: ApiErrorKind, message: string) { super(message); this.name = 'ApiError'; this.kind = kind; }
}
export type GetJson = <T>(path: string, timeoutMs?: number) => Promise<T>;

/** One request to the Gameweek Edge proxy. Every failure becomes an ApiError. */
export function createApi(base: string, fetchImpl: typeof fetch = fetch): GetJson {
  return async <T>(path: string, timeoutMs = 15000): Promise<T> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      let r: Response;
      try {
        r = await fetchImpl(base + path, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      } catch {
        throw new ApiError('offline', `no answer from ${path}`);
      }
      if (r.status === 404) throw new ApiError('notfound', path);
      if (!r.ok) throw new ApiError('server', `${path} answered ${r.status}`);
      try { return (await r.json()) as T; } catch { throw new ApiError('server', `${path} did not send JSON`); }
    } finally { clearTimeout(timer); }
  };
}
