import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ChatEvent, ChatMessage } from '../../../shared/types';
import { Sprite } from '../pixel';
import type { SpriteState } from '../pixel';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { useVoice } from '../voice';
import type { VoiceState } from '../voice';
import { useAgentChat } from '../hooks/useAgentChat';
import '../styles/candidate.css';

const STATE_LABEL: Record<VoiceState, string> = {
  idle: 'mic off',
  loading: 'loading voice models…',
  listening: 'listening',
  user_speaking: 'hearing you',
  thinking: 'thinking',
  agent_speaking: 'speaking (talk to interrupt)',
};

function spriteFor(v: VoiceState, streaming: boolean): SpriteState {
  if (v === 'agent_speaking') return 'talking';
  if (v === 'user_speaking') return 'listening';
  if (v === 'thinking' || streaming) return 'thinking';
  if (v === 'listening') return 'listening';
  return 'idle';
}

export interface AgentChatPanelProps {
  who: 'humpty' | 'dumpty';
  path: string;
  extra?: Record<string, unknown>;
  initial: ChatMessage[];
  placeholder: string;
  onEvent?: (e: ChatEvent) => void;
  /** called after each completed reply (e.g. to refresh matches) */
  onReplyDone?: () => void;
  /** optional content between the conversation and the input (e.g. the "I understood" strip); backward compatible */
  belowLog?: ReactNode;
}

export function AgentChatPanel({ who, path, extra, initial, placeholder, onEvent, onReplyDone, belowLog }: AgentChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [interim, setInterim] = useState('');
  const [stt, setStt] = useState<'whisper' | 'browser'>('browser');
  const [tts, setTts] = useState<'browser' | 'kokoro'>('browser');
  const logRef = useRef<HTMLDivElement>(null);
  const voiceActive = useRef(false);
  const sendRef = useRef<(t: string) => Promise<void>>(async () => undefined);

  const voice = useVoice({ stt, tts }, {
    onTranscript: (t) => { setInterim(''); void sendRef.current(t); },
    onInterim: setInterim,
  });
  voiceActive.current = voice.state !== 'idle' && voice.state !== 'loading';

  const chat = useAgentChat({
    path, extra, initial, onEvent,
    onReplyStream: (stream) => {
      if (voiceActive.current) void voice.speak(stream);
    },
    onReplyDone: () => { voice.setThinking(false); onReplyDone?.(); },
  });
  sendRef.current = async (t: string) => {
    if (voiceActive.current) voice.setThinking(true);
    await chat.send(t);
  };

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [chat.messages]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = draft;
    if (!t.trim()) return;
    setDraft('');
    if (voiceActive.current) voice.interrupt();
    void sendRef.current(t);
  };

  const talking = voice.state !== 'idle';
  const name = who === 'humpty' ? 'Humpty' : 'Dumpty';

  return (
    <div className="chat">
      <div className="chat__stage">
        <Sprite who={who} scale={5} state={spriteFor(voice.state, chat.streaming)} mouth={voice.speakLevel} label={name} />
        <div className="chat__status" aria-live="polite">{STATE_LABEL[voice.state]}</div>
      </div>

      <div className="chat__log" ref={logRef} role="log" aria-live="polite" aria-label={`Conversation with ${name}`}>
        {chat.messages.map((m) => (
          <div key={m.id} className={`px-bubble-row${m.role === 'user' ? ' px-bubble-row--user' : ''}`}>
            <div className={`px-bubble px-bubble--${m.role}`}>
              {m.role === 'agent' && <span className="px-bubble__name">{name}</span>}
              {m.text || (m.role === 'agent' && chat.streaming ? <span className="px-bubble__dots" aria-label="typing"><i /><i /><i /></span> : '')}
            </div>
          </div>
        ))}
      </div>

      {belowLog}
      {talking && <div className="interim" aria-live="polite">{interim}</div>}
      {chat.error && <p className="err" role="alert">{chat.error}</p>}

      <form className="chat__form" onSubmit={submit}>
        <PixelInput label="Message" hideLabel value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} autoComplete="off" maxLength={4000} />
        <PixelButton type="submit" loading={chat.streaming && !voice.speakLevel}>Send</PixelButton>
      </form>

      <div className="chat__voice">
        <PixelButton size="sm" variant={talking ? 'danger' : 'secondary'} onClick={() => (talking ? voice.stop() : void voice.start())} aria-pressed={talking}>
          {talking ? 'Stop talking' : 'Talk to ' + name}
        </PixelButton>
        <label className="small">Ears&nbsp;
          <select value={stt} disabled={talking} onChange={(e) => setStt(e.target.value as 'whisper' | 'browser')}>
            <option value="browser">Browser (fast)</option>
            <option value="whisper">Whisper (private, local)</option>
          </select>
        </label>
        <label className="small">Voice&nbsp;
          <select value={tts} disabled={talking} onChange={(e) => setTts(e.target.value as 'browser' | 'kokoro')}>
            <option value="browser">Browser</option>
            <option value="kokoro">Kokoro (local model)</option>
          </select>
        </label>
        {talking && <span className="mic-level" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={voice.micLevel}><i style={{ width: `${Math.round(voice.micLevel * 100)}%` }} /></span>}
        {voice.progress && <span className="small">{voice.progress.label} {Math.round(voice.progress.pct)}%</span>}
        {voice.error && <span className="err">{voice.error.message}</span>}
      </div>
    </div>
  );
}
