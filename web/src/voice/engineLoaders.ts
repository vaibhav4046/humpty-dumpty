/**
 * Model loading with the fallback chains. Browser only. Nothing here throws for "this engine is unavailable":
 *   STT: Whisper (WebGPU, else WASM tiny) -> browser SpeechRecognition -> null (no listening, you type)
 *   TTS: Kokoro (WebGPU, else WASM q8)    -> browser speechSynthesis    -> null (replies stay text)
 * Every step down is reported through `io.notice` in words a user can act on.
 */
import { isModelCached } from './cache';
import { describeModelError, makeNotice, offlineNotice } from './errors';
import { BrowserStt, isBrowserSttSupported } from './stt/browser';
import { WhisperStt } from './stt/whisper';
import { KokoroTts } from './tts/kokoro';
import { BrowserTts, isBrowserTtsSupported } from './tts/browser';
import { SpeechPipeline, type PipelineHooks } from './tts/pipeline';
import type { VoiceCapabilities, VoiceNotice, VoiceOptions } from './types';

export interface LoadIo {
  progress(label: string, pct: number): void;
  /** Non-fatal problem (fallback taken). */
  notice(n: VoiceNotice): void;
}

export interface SttSetup {
  whisper: WhisperStt | null;
  browser: BrowserStt | null;
  label: VoiceCapabilities['stt'];
}

const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

export async function loadStt(
  kind: VoiceOptions['stt'],
  lang: string,
  io: LoadIo,
  onText: (text: string) => void,
  onFatal: (e: Error) => void,
): Promise<SttSetup | null> {
  const browserFallback = 'the browser speech recognition is used instead';
  if (kind === 'whisper') {
    if (isOffline() && !(await isModelCached('whisper'))) {
      io.notice(offlineNotice('speech recognition', browserFallback));
    } else {
      const whisper = new WhisperStt();
      whisper.onNotice = (m) => io.notice(makeNotice('info', 'model-load', m));
      try {
        const info = await whisper.load((pct) => io.progress('Speech recognition model (Whisper)', pct));
        return { whisper, browser: null, label: info.device === 'webgpu' ? 'whisper-webgpu' : 'whisper-wasm' };
      } catch (e) {
        whisper.dispose();
        io.notice(describeModelError('speech recognition', browserFallback, e));
      }
    }
  }
  if (!isBrowserSttSupported()) {
    io.notice(
      makeNotice('warn', 'no-stt', 'Speech recognition is not available in this browser (try Chrome, Edge or Safari), so type your answers. Replies are still spoken.'),
    );
    return null;
  }
  return { whisper: null, browser: new BrowserStt(lang, onText, onFatal), label: 'browser' };
}

/** Anything that can speak and be cut off; the pipeline's backend type is hidden behind it. */
export interface Speaker {
  speak(input: string | AsyncIterable<string>): Promise<void>;
  cancel(): void;
  dispose(): void;
  label: VoiceCapabilities['tts'];
}

export async function loadTts(
  kind: VoiceOptions['tts'],
  context: AudioContext,
  lang: string,
  hooks: PipelineHooks,
  onSpeakLevel: (v: number) => void,
  io: LoadIo,
): Promise<Speaker | null> {
  const browserFallback = 'the browser voice is used instead';
  if (kind === 'kokoro') {
    if (isOffline() && !(await isModelCached('kokoro'))) {
      io.notice(offlineNotice('voice', browserFallback));
    } else {
      const kokoro = new KokoroTts(context, lang, onSpeakLevel);
      kokoro.onNotice = (m) => io.notice(makeNotice('info', 'model-load', m));
      try {
        await kokoro.load((pct) => io.progress('Voice model (Kokoro)', pct));
        const pipe = new SpeechPipeline(kokoro, hooks);
        return {
          speak: (i) => pipe.speak(i),
          cancel: () => pipe.cancel(),
          dispose: () => kokoro.dispose(),
          label: kokoro.device === 'webgpu' ? 'kokoro-webgpu' : 'kokoro-wasm',
        };
      } catch (e) {
        kokoro.dispose();
        io.notice(describeModelError('voice', browserFallback, e));
      }
    }
  }
  if (!isBrowserTtsSupported()) {
    io.notice(makeNotice('warn', 'no-tts', 'Speech output is not available in this browser, so replies stay as text.'));
    return null;
  }
  const browser = new BrowserTts(lang, onSpeakLevel);
  const pipe = new SpeechPipeline(browser, hooks);
  return { speak: (i) => pipe.speak(i), cancel: () => pipe.cancel(), dispose: () => browser.dispose(), label: 'browser' };
}
