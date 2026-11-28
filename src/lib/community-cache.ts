/** Short-lived, bounded memory only. Never persist Community responses to disk. */
export function createCommunityCache(ttl = 30_000, limit = 16, now = Date.now) {
  const entries = new Map<string, { value: unknown; expires: number }>();
  const pending = new Map<string, Promise<unknown>>();
  let generation = 0;
  return {
    clear() {
      generation++;
      entries.clear();
      pending.clear();
    },
    async read<T>(
      key: string,
      fetcher: () => Promise<T>,
      cacheable: (value: T) => boolean,
    ): Promise<T> {
      const cached = entries.get(key);
      if (cached && cached.expires > now()) return cached.value as T;
      entries.delete(key);
      const running = pending.get(key);
      if (running) return running as Promise<T>;
      const version = generation;
      const request = Promise.resolve()
        .then(fetcher)
        .then((value) => {
          if (version === generation && cacheable(value)) {
            for (const [name, entry] of entries)
              if (entry.expires <= now()) entries.delete(name);
            while (entries.size >= limit)
              entries.delete(entries.keys().next().value!);
            entries.set(key, { value, expires: now() + ttl });
          }
          return value;
        })
        .finally(() => {
          if (pending.get(key) === request) pending.delete(key);
        });
      pending.set(key, request);
      return request;
    },
  };
}
