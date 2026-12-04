import { useEffect } from 'react';

export const SITE_NAME = 'Humpty & Dumpty';

/** "Page · Humpty & Dumpty", or just the site name when there is no page title. */
export function formatTitle(page?: string | null): string {
  const p = page?.trim();
  return p ? `${p} · ${SITE_NAME}` : SITE_NAME;
}

export function useDocumentTitle(page?: string | null): void {
  useEffect(() => {
    document.title = formatTitle(page);
  }, [page]);
}
