/** Model loading with automatic fallbacks (whisper -> browser STT, kokoro -> browser TTS). Browser only. */
import { BrowserStt, isBrowserSttSupported } from './stt/browser';
import { WhisperStt } from './stt/whisper';
import { KokoroTts } from './tts/kokoro';
import { BrowserTts, isBrowserTtsSupported } from './tts/browser';
import { SpeechPipeline, type PipelineHooks } from './tts/pipeline';
import type { VoiceOptions } from './types';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface LoadIo {
  progress(label: string, pct: number): void;
  /** Non-fatal problem (fallback taken). */
  warn(e: Error): void;
}

export interface SttSetup {
  whisper: WhisperStt | null;
  browser: BrowserStt | null;
}

export async function loadStt(
  kind: VoiceOptions['stt'],
  lang: string,
  io: LoadIo,
  onText: (text: string) => void,
  onFatal: (e: Error) => void,
): Promise<SttSetup> {
  if (kind === 'whisper') {
    const whisper = new WhisperStt();
    whisper.onNotice = (m) => io.warn(new Error(m));
    try {
      await whisper.load((pct) => io.progress('Speech recognition model (Whisper)', pct));
      return { whisper, browser: null };
    } catch (e) {
      whisper.dispose();
      io.warn(new Error(`Whisper failed to load (${errText(e)}). Falling back to browser speech recognition.`));
    }
  }
  if (!isBrowserSttSupported()) {
    throw new Error('No speech recognition is available: Whisper failed and this browser has no Web Speech API.');
  }
  return { whisper: null, browser: new BrowserStt(lang, onText, onFatal) };
}

/** Anything that can speak and be cut off; the pipeline's backend type is hidden behind it. */
export interface Speaker {
  speak(input: string | AsyncIterable<string>): Promise<void>;
  cancel(): void;
  dispose(): void;
}

export async function loadTts(
  kind: VoiceOptions['tts'],
  context: AudioContext,
  lang: string,
  hooks: PipelineHooks,
  onSpeakLevel: (v: number) => void,
  io: LoadIo,
): Promise<Speaker> {
  if (kind === 'kokoro') {
    const kokoro = new KokoroTts(context, lang, onSpeakLevel);
    kokoro.onNotice = (m) => io.warn(new Error(m));
    try {
      await kokoro.load((pct) => io.progress('Voice model (Kokoro)', pct));
      const pipe = new SpeechPipeline(kokoro, hooks);
      return { speak: (i) => pipe.speak(i), cancel: () => pipe.cancel(), dispose: () => kokoro.dispose() };
    } catch (e) {
      kokoro.dispose();
      io.warn(new Error(`Kokoro failed to load (${errText(e)}). Falling back to the browser voice.`));
    }
  }
  if (!isBrowserTtsSupported()) throw new Error('No speech synthesis is available in this browser.');
  const browser = new BrowserTts(lang, onSpeakLevel);
  const pipe = new SpeechPipeline(browser, hooks);
  return { speak: (i) => pipe.speak(i), cancel: () => pipe.cancel(), dispose: () => browser.dispose() };
}
