// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceNotice } from './types';

const h = vi.hoisted(() => ({
  whisperLoad: vi.fn(),
  kokoroLoad: vi.fn(),
  sttSupported: true,
  ttsSupported: true,
  cached: false,
}));

vi.mock('./stt/whisper', () => ({
  WhisperStt: class {
    onNotice = () => undefined;
    load = h.whisperLoad;
    dispose = vi.fn();
  },
}));
vi.mock('./stt/browser', () => ({
  isBrowserSttSupported: () => h.sttSupported,
  BrowserStt: class {
    start = vi.fn();
    stop = vi.fn();
  },
}));
vi.mock('./tts/kokoro', () => ({
  KokoroTts: class {
    device = 'wasm';
    onNotice = () => undefined;
    load = h.kokoroLoad;
    dispose = vi.fn();
  },
}));
vi.mock('./tts/browser', () => ({
  isBrowserTtsSupported: () => h.ttsSupported,
  BrowserTts: class {
    dispose = vi.fn();
  },
}));
vi.mock('./cache', () => ({ isModelCached: async () => h.cached }));

import { loadStt, loadTts } from './engineLoaders';

const hooks = { onStart: () => true, onIdle: () => undefined };
const ctx = {} as AudioContext;
let notices: VoiceNotice[];
const io = () => ({ progress: vi.fn(), notice: (n: VoiceNotice) => void notices.push(n) });

function setOnline(on: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: on, configurable: true });
}

beforeEach(() => {
  notices = [];
  h.sttSupported = h.ttsSupported = true;
  h.cached = false;
  h.whisperLoad.mockReset();
  h.kokoroLoad.mockReset();
  setOnline(true);
});
afterEach(() => setOnline(true));

describe('loadStt fallback chain: Whisper -> browser SpeechRecognition -> none', () => {
  it('uses Whisper when it loads, and reports the device it landed on', async () => {
    h.whisperLoad.mockResolvedValue({ device: 'webgpu', model: 'm' });
    const s = await loadStt('whisper', 'en-US', io(), () => undefined, () => undefined);
    expect(s?.label).toBe('whisper-webgpu');
    expect(s?.whisper).not.toBeNull();
    expect(notices).toEqual([]);
  });

  it('labels the WASM build when WebGPU was not used', async () => {
    h.whisperLoad.mockResolvedValue({ device: 'wasm', model: 'm' });
    expect((await loadStt('whisper', 'en-US', io(), () => undefined, () => undefined))?.label).toBe('whisper-wasm');
  });

  it('falls back to browser recognition when Whisper fails, with a notice', async () => {
    h.whisperLoad.mockRejectedValue(new Error('network error'));
    const s = await loadStt('whisper', 'en-US', io(), () => undefined, () => undefined);
    expect(s?.label).toBe('browser');
    expect(s?.whisper).toBeNull();
    expect(notices).toHaveLength(1);
    expect(notices[0].kind).toBe('model-load');
    expect(notices[0].message).toMatch(/browser speech recognition is used instead/);
  });

  it('skips the download entirely when offline and the model is not saved', async () => {
    setOnline(false);
    const s = await loadStt('whisper', 'en-US', io(), () => undefined, () => undefined);
    expect(h.whisperLoad).not.toHaveBeenCalled();
    expect(s?.label).toBe('browser');
    expect(notices[0].kind).toBe('offline');
  });

  it('still tries Whisper offline when the model is already saved on the device', async () => {
    setOnline(false);
    h.cached = true;
    h.whisperLoad.mockResolvedValue({ device: 'wasm', model: 'm' });
    expect((await loadStt('whisper', 'en-US', io(), () => undefined, () => undefined))?.label).toBe('whisper-wasm');
  });

  it('returns null (text only) when neither Whisper nor the browser can listen', async () => {
    h.whisperLoad.mockRejectedValue(new Error('boom'));
    h.sttSupported = false;
    expect(await loadStt('whisper', 'en-US', io(), () => undefined, () => undefined)).toBeNull();
    expect(notices.map((n) => n.kind)).toEqual(['model-load', 'no-stt']);
  });

  it('stt "browser" never touches Whisper', async () => {
    const s = await loadStt('browser', 'en-US', io(), () => undefined, () => undefined);
    expect(h.whisperLoad).not.toHaveBeenCalled();
    expect(s?.label).toBe('browser');
  });
});

describe('loadTts fallback chain: Kokoro -> speechSynthesis -> none', () => {
  it('uses Kokoro when it loads', async () => {
    h.kokoroLoad.mockResolvedValue(undefined);
    const t = await loadTts('kokoro', ctx, 'en-US', hooks, () => undefined, io());
    expect(t?.label).toBe('kokoro-wasm');
  });

  it('falls back to the browser voice when Kokoro fails', async () => {
    h.kokoroLoad.mockRejectedValue(new Error('wasm blocked'));
    const t = await loadTts('kokoro', ctx, 'en-US', hooks, () => undefined, io());
    expect(t?.label).toBe('browser');
    expect(notices[0].message).toMatch(/wasm blocked/);
  });

  it('skips Kokoro offline when not saved', async () => {
    setOnline(false);
    const t = await loadTts('kokoro', ctx, 'en-US', hooks, () => undefined, io());
    expect(h.kokoroLoad).not.toHaveBeenCalled();
    expect(t?.label).toBe('browser');
    expect(notices[0].kind).toBe('offline');
  });

  it('returns null (replies stay text) when there is no speech output at all', async () => {
    h.kokoroLoad.mockRejectedValue(new Error('x'));
    h.ttsSupported = false;
    expect(await loadTts('kokoro', ctx, 'en-US', hooks, () => undefined, io())).toBeNull();
    expect(notices.map((n) => n.kind)).toEqual(['model-load', 'no-tts']);
  });
});
