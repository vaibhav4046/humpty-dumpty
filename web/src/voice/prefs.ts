/** Voice preferences kept on this device (localStorage). */
const KEY = 'hd:voice:localModels';

interface ConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Default for a first-time visitor: on-device models, except on data-saver or slow connections. */
export function defaultLocalModels(
  conn: ConnectionLike | undefined = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { connection?: ConnectionLike }).connection,
): boolean {
  if (!conn) return true;
  return !conn.saveData && !/^(slow-2g|2g|3g)$/.test(conn.effectiveType ?? '');
}

export function loadLocalModelsPref(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): boolean {
  let v: string | null | undefined;
  try {
    v = storage?.getItem(KEY);
  } catch {
    v = undefined;
  }
  return v === '1' ? true : v === '0' ? false : defaultLocalModels();
}

export function saveLocalModelsPref(on: boolean, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(KEY, on ? '1' : '0');
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

const KOKORO_KEY = 'hd:voice:kokoroVoice';

/**
 * The on-device Kokoro voice is opt-in. Measured on an Intel Gen-12LP iGPU (docs/VOICE.md) it generated audio slower than real time
 * on both WASM (about 4-8x slower) and WebGPU (about 1.5x slower), and it is an 89-311 MB download, so the browser voice is the default.
 */
export function loadKokoroPref(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): boolean {
  try {
    return storage?.getItem(KOKORO_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveKokoroPref(on: boolean, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(KOKORO_KEY, on ? '1' : '0');
  } catch {
    /* private mode */
  }
}

const GPU_KEY = 'hd:voice:gpu';

/**
 * WebGPU for Whisper and Kokoro is opt-in (`localStorage.setItem('hd:voice:gpu', '1')`). Measured on an Intel Gen-12LP iGPU
 * (docs/VOICE.md): Whisper base.en on WebGPU took about 6 s per segment against about 1.4 s for tiny.en on WASM, and the WebGPU
 * models are 5x larger downloads, so the CPU path is the default until a discrete GPU shows otherwise.
 */
export function gpuOptIn(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): boolean {
  try {
    return storage?.getItem(GPU_KEY) === '1';
  } catch {
    return false;
  }
}
