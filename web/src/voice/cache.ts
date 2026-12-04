/**
 * Model cache. transformers.js (and the copy inside kokoro-js) store downloaded model files in Cache Storage under
 * 'transformers-cache' and 'kokoro-voices'. A file is only written once fully downloaded, so a cached key means complete.
 * This module reads that state for the UI, asks the browser not to evict it, and can remove it.
 */
const CACHE_NAMES = ['transformers-cache', 'kokoro-voices'] as const;

export type ModelKind = 'whisper' | 'kokoro';
const MARKERS: Record<ModelKind, RegExp> = {
  whisper: /whisper-(tiny|base)\.en\/.*\.onnx/,
  kokoro: /Kokoro-82M.*\.onnx/,
};

const hasCacheApi = (): boolean => typeof caches !== 'undefined';

async function cachedUrls(): Promise<string[]> {
  if (!hasCacheApi()) return [];
  try {
    const out: string[] = [];
    for (const name of CACHE_NAMES) {
      if (!(await caches.has(name))) continue;
      const cache = await caches.open(name);
      for (const req of await cache.keys()) out.push(req.url);
    }
    return out;
  } catch {
    return [];
  }
}

/** Is the model weight file for this component already on the device? */
export async function isModelCached(kind: ModelKind): Promise<boolean> {
  return (await cachedUrls()).some((u) => MARKERS[kind].test(u));
}

export interface CacheStatus {
  whisper: boolean;
  kokoro: boolean;
  /** Bytes this origin uses in total (estimate, includes the site's own caches). Null when unsupported. */
  usageBytes: number | null;
  persisted: boolean | null;
}

export async function getCacheStatus(): Promise<CacheStatus> {
  const urls = await cachedUrls();
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  const est = storage?.estimate ? await storage.estimate().catch(() => null) : null;
  const persisted = storage?.persisted ? await storage.persisted().catch(() => null) : null;
  return {
    whisper: urls.some((u) => MARKERS.whisper.test(u)),
    kokoro: urls.some((u) => MARKERS.kokoro.test(u)),
    usageBytes: est?.usage ?? null,
    persisted,
  };
}

/** Ask the browser to keep the downloaded models (best effort). */
export async function requestPersistence(): Promise<boolean> {
  try {
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
    return storage?.persist ? await storage.persist() : false;
  } catch {
    return false;
  }
}

/** Delete every downloaded voice model. Returns how many caches were removed. */
export async function clearModelCache(): Promise<number> {
  if (!hasCacheApi()) return 0;
  let n = 0;
  for (const name of CACHE_NAMES) if (await caches.delete(name).catch(() => false)) n++;
  return n;
}
