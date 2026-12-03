import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useVoice } from '../src/voice';
import type { VoiceOptions } from '../src/voice';
import { installFakeMic } from './fakeMic';

interface LogLine {
  kind: 'you' | 'agent' | 'interim' | 'err' | 'sys';
  text: string;
}

/** Test hook: lets browser automation read what happened without scraping the DOM. */
interface LabProbe {
  states: { t: number; state: string }[];
  transcripts: { t: number; text: string }[];
  errors: string[];
  micPeak: number;
  speakPeak: number;
  api?: { speak(t: string): Promise<void>; interrupt(): void };
}
declare global {
  interface Window {
    __voiceLab?: LabProbe;
  }
}
const fakeMicUrl = new URLSearchParams(location.search).get('fakeMic');
if (fakeMicUrl) installFakeMic(fakeMicUrl);

const probe: LabProbe = { states: [], transcripts: [], errors: [], micPeak: 0, speakPeak: 0 };
window.__voiceLab = probe;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Fake LLM: streams the words of a reply one at a time. */
async function* fakeLlm(text: string, gapMs: number): AsyncGenerator<string> {
  for (const w of text.split(/(?<=\s)/)) {
    await sleep(gapMs);
    yield w;
  }
}

function Lab() {
  const params = new URLSearchParams(location.search);
  const [stt, setStt] = useState<VoiceOptions['stt']>(params.get('stt') === 'browser' ? 'browser' : 'whisper');
  const [tts, setTts] = useState<VoiceOptions['tts']>(params.get('tts') === 'kokoro' ? 'kokoro' : 'browser');
  const [echo, setEcho] = useState(true);
  const [text, setText] = useState('Hello! I am Humpty. Tell me about your last job, and what you would like next.');
  const [log, setLog] = useState<LogLine[]>([]);
  const [interim, setInterim] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  const echoRef = useRef(echo);
  echoRef.current = echo;

  const add = useCallback((kind: LogLine['kind'], line: string) => setLog((l) => [...l, { kind, text: line }]), []);

  // Declared before `voice` exists; resolved lazily through a ref.
  const voiceRef = useRef<ReturnType<typeof useVoice> | null>(null);
  const voice = useVoice(
    { stt, tts, lang: 'en-GB' },
    {
      onInterim: (t) => setInterim(t),
      onTranscript: (t) => {
        setInterim('');
        probe.transcripts.push({ t: Date.now(), text: t });
        add('you', `YOU: ${t}`);
        const v = voiceRef.current;
        if (!v || !echoRef.current) return;
        v.setThinking(true);
        void v.speak(`You said: ${t}`).catch(() => undefined);
      },
      onError: (e) => {
        probe.errors.push(e.message);
        add('err', `ERROR: ${e.message}`);
      },
    },
  );
  voiceRef.current = voice;
  probe.api = { speak: (t) => voice.speak(t), interrupt: voice.interrupt };
  probe.micPeak = Math.max(probe.micPeak, voice.micLevel);
  probe.speakPeak = Math.max(probe.speakPeak, voice.speakLevel);

  useEffect(() => {
    if (params.get('autostart') === '1') void voiceRef.current?.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    probe.states.push({ t: Date.now(), state: voice.state });
    add('sys', `state -> ${voice.state}`);
  }, [voice.state, add]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log, interim]);

  const busy = voice.state === 'loading';
  const running = voice.state !== 'idle';

  return (
    <>
      <h1>Humpty &amp; Dumpty voice lab</h1>
      <div className="row">
        <label>
          STT{' '}
          <select value={stt} disabled={running} onChange={(e) => setStt(e.target.value as VoiceOptions['stt'])}>
            <option value="whisper">whisper (local)</option>
            <option value="browser">browser (Web Speech)</option>
          </select>
        </label>
        <label>
          TTS{' '}
          <select value={tts} disabled={running} onChange={(e) => setTts(e.target.value as VoiceOptions['tts'])}>
            <option value="browser">browser (speechSynthesis)</option>
            <option value="kokoro">kokoro (local)</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={echo} onChange={(e) => setEcho(e.target.checked)} /> echo bot
        </label>
        <button id="start" onClick={() => void voice.start()} disabled={running}>
          Start
        </button>
        <button id="stop" onClick={voice.stop} disabled={!running}>
          Stop
        </button>
        <span className="badge" id="state" data-state={voice.state}>
          {voice.state}
        </span>
        {busy && voice.progress && (
          <span id="progress">
            {voice.progress.label}: {voice.progress.pct}%
          </span>
        )}
      </div>
      <div className="row">
        mic <div className="meter"><i id="mic-level" style={{ width: `${voice.micLevel * 100}%` }} /></div>
        speak <div className="meter"><i id="speak-level" style={{ width: `${voice.speakLevel * 100}%` }} /></div>
      </div>
      <div className="row">
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} />
        <button id="speak" disabled={!running} onClick={() => void voice.speak(text).catch(() => undefined)}>
          Speak
        </button>
        <button id="speak-stream" disabled={!running} onClick={() => void voice.speak(fakeLlm(text, 70)).catch(() => undefined)}>
          Speak (streamed tokens)
        </button>
        <button id="interrupt" disabled={!running} onClick={voice.interrupt}>
          Interrupt
        </button>
        <button id="think" disabled={!running} onClick={() => voice.setThinking(voice.state !== 'thinking')}>
          Toggle thinking
        </button>
      </div>
      <div id="log" ref={logRef}>
        {log.map((l, i) => (
          <div key={i} className={l.kind === 'sys' ? undefined : l.kind}>
            {l.text}
          </div>
        ))}
        {interim && <div className="interim">... {interim}</div>}
      </div>
    </>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Lab />
  </StrictMode>,
);
