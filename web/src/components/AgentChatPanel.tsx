import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ChatEvent, ChatMessage } from '../../../shared/types';
import { Sprite } from '../pixel';
import type { SpriteState } from '../pixel';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { loadKokoroPref, loadLocalModelsPref, saveKokoroPref, saveLocalModelsPref, useVoice } from '../voice';
import type { VoiceState } from '../voice';
import { VoiceControls } from '../voice/ui/VoiceControls';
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
  // On-device Whisper by default (falls back to the browser's speech recognition, then to typing); Kokoro is an opt-in upgrade
  // (it was slower than real time on the one machine measured, docs/VOICE.md). Both choices are remembered on this device.
  const [localModels, setLocalModels] = useState(loadLocalModelsPref);
  const [kokoroVoice, setKokoroVoice] = useState(loadKokoroPref);
  const stt = localModels ? 'whisper' : 'browser';
  const tts = kokoroVoice ? 'kokoro' : 'browser';
  const changeLocalModels = (on: boolean) => { setLocalModels(on); saveLocalModelsPref(on); };
  const changeKokoroVoice = (on: boolean) => { setKokoroVoice(on); saveKokoroPref(on); };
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
        <div className="chat__status" role="status" data-state={voice.state}>{STATE_LABEL[voice.state]}</div>
      </div>

      <div className="chat__log" ref={logRef} role="log" aria-live="polite" aria-busy={chat.streaming} aria-label={`Conversation with ${name}`}>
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

      <VoiceControls voice={voice} name={name} localModels={localModels} onLocalModelsChange={changeLocalModels} kokoroVoice={kokoroVoice} onKokoroVoiceChange={changeKokoroVoice} />
    </div>
  );
}
