import { describe, expect, it } from 'vitest';
import { describeMicError, describeModelError } from './errors';
import { defaultLocalModels, loadLocalModelsPref, saveLocalModelsPref } from './prefs';
import { estimateDownload, MODEL_MB } from './modelInfo';

const dom = (name: string): Error => Object.assign(new Error(name), { name });

describe('describeMicError', () => {
  it('maps the browser errors to actionable notices that keep typing available', () => {
    expect(describeMicError(dom('NotAllowedError'), true).kind).toBe('mic-denied');
    expect(describeMicError(dom('NotFoundError'), true).kind).toBe('mic-missing');
    expect(describeMicError(dom('NotReadableError'), true).kind).toBe('mic-busy');
    expect(describeMicError(new Error('This browser has no microphone access (getUserMedia).'), true).kind).toBe('mic-unsupported');
    expect(describeMicError(dom('NotAllowedError'), false).kind).toBe('insecure-context');
    for (const n of ['NotAllowedError', 'NotFoundError', 'NotReadableError']) {
      expect(describeMicError(dom(n), true).message).toMatch(/Typing still works/);
    }
  });
});

describe('describeModelError', () => {
  it('says offline when there is no network, and includes the fallback', () => {
    const off = describeModelError('voice', 'the browser voice is used instead', new Error('fetch failed'), false);
    expect(off.kind).toBe('offline');
    expect(off.message).toMatch(/offline/);
    expect(off.message).toMatch(/browser voice is used instead/);
    const on = describeModelError('voice', 'x', new Error('fetch failed'), true);
    expect(on.kind).toBe('model-load');
    expect(on.message).toMatch(/fetch failed/);
  });
});

describe('local model preference', () => {
  const mem = (initial: string | null) => {
    let v = initial;
    return { getItem: () => v, setItem: (_k: string, x: string) => void (v = x) };
  };
  it('defaults on, off on data saver or slow links, and remembers the user choice', () => {
    expect(defaultLocalModels(undefined)).toBe(true);
    expect(defaultLocalModels({ saveData: true })).toBe(false);
    expect(defaultLocalModels({ effectiveType: '3g' })).toBe(false);
    expect(defaultLocalModels({ effectiveType: '4g' })).toBe(true);
    const s = mem(null);
    saveLocalModelsPref(false, s);
    expect(loadLocalModelsPref(s)).toBe(false);
    saveLocalModelsPref(true, s);
    expect(loadLocalModelsPref(s)).toBe(true);
  });
  it('survives a storage that throws', () => {
    const bad = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(() => saveLocalModelsPref(false, bad)).not.toThrow();
    expect(typeof loadLocalModelsPref(bad)).toBe('boolean');
  });
});

describe('estimateDownload', () => {
  it('counts only the models that will be used, larger ones with the GPU opt-in', () => {
    expect(estimateDownload({ whisper: true, kokoro: false, gpu: false }).modelsMb).toBe(MODEL_MB.whisperWasm);
    expect(estimateDownload({ whisper: true, kokoro: true, gpu: false }).modelsMb).toBe(MODEL_MB.whisperWasm + MODEL_MB.kokoroWasm);
    expect(estimateDownload({ whisper: true, kokoro: true, gpu: true }).modelsMb).toBe(MODEL_MB.whisperGpu + MODEL_MB.kokoroGpu);
    expect(estimateDownload({ whisper: false, kokoro: false, gpu: false }).modelsMb).toBe(0);
  });
});
