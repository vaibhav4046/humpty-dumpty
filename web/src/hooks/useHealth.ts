import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Health } from '../api';

// One request per page load, shared by every component that asks. A failure is not cached, so a later mount retries.
let shared: Promise<Health> | null = null;
function load(): Promise<Health> {
  shared ??= api.health().catch((e: unknown) => {
    shared = null;
    throw e;
  });
  return shared;
}

/** /api/health, or null until it arrives (and forever if the server cannot be reached). */
export function useHealth(): Health | null {
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => {
    let alive = true;
    load().then((h) => { if (alive) setHealth(h); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return health;
}
