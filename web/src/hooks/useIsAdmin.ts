import { useEffect, useState } from 'react';
import { trustApi } from '../api.trust';
import { useAuth } from '../auth';

// One lookup per signed-in account (the answer cannot change without a new account or an env change), shared by the header and the admin page.
const cache = new Map<string, Promise<boolean>>();
function lookup(userId: string): Promise<boolean> {
  let p = cache.get(userId);
  if (!p) {
    p = trustApi.isAdmin().catch(() => { cache.delete(userId); return false; });
    cache.set(userId, p);
  }
  return p;
}

/** true / false once known, null while loading or signed out. The server still enforces every admin route; this only decides what to show. */
export function useIsAdmin(): boolean | null {
  const { user } = useAuth();
  const id = user?.id ?? '';
  const [state, setState] = useState<{ id: string; admin: boolean } | null>(null);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    void lookup(id).then((admin) => { if (alive) setState({ id, admin }); });
    return () => { alive = false; };
  }, [id]);
  return state && state.id === id ? state.admin : null;
}

/** Test hook: forget what was learned. */
export const resetAdminCache = (): void => cache.clear();
