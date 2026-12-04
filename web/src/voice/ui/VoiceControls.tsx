import { useCallback, useEffect, useState } from 'react';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { clearModelCache, getCacheStatus } from '../cache';
import type { CacheStatus } from '../cache';
import { detectWebGpu, estimateDownload } from '../modelInfo';
import { gpuOptIn } from '../prefs';
import type { UseVoice } from '../useVoice';
import type { VoiceCapabilities } from '../types';
import { usePushToTalk } from './usePushToTalk';
import { VoiceMetricsPanel } from './VoiceMetricsPanel';
import '../../styles/voice.css';

const STT_LABEL: Record<VoiceCapabilities['stt'], string> = {
  'whisper-webgpu': 'Whisper on your GPU',
  'whisper-wasm': 'Whisper on your CPU',
  browser: "your browser's speech recognition",
  none: 'nothing (type your answers)',
};
const TTS_LABEL: Record<VoiceCapabilities['tts'], string> = {
  'kokoro-webgpu': 'Kokoro on your GPU',
  'kokoro-wasm': 'Kokoro on your CPU',
  browser: "your browser's voice",
  none: 'nothing (replies stay text)',
};

export interface VoiceControlsProps {
  voice: UseVoice;
  /** Agent name, for labels. */
  name: string;
  /** On-device Whisper for hearing. */
  localModels: boolean;
  onLocalModelsChange(on: boolean): void;
  /** On-device Kokoro for the voice (opt-in: large download, needs a fast computer). */
  kokoroVoice: boolean;
  onKokoroVoiceChange(on: boolean): void;
}

/** Everything around the Talk button: consent notice, download progress, engines in use, fallbacks, push-to-talk, timings. */
export function VoiceControls({ voice, name, localModels, onLocalModelsChange, kokoroVoice, onKokoroVoiceChange }: VoiceControlsProps) {
  const [cache, setCache] = useState<CacheStatus | null>(null);
  const [gpu, setGpu] = useState<boolean | null>(null);
  const [ptt, setPtt] = useState(false);
  const talking = voice.state !== 'idle';
  const loading = voice.state === 'loading';

  const refreshCache = useCallback(() => void getCacheStatus().then(setCache), []);
  useEffect(() => {
    refreshCache();
    void detectWebGpu().then((ok) => setGpu(ok && gpuOptIn()));
  }, [refreshCache]);
  // Models land in the cache while loading; look again once the session is up.
  useEffect(() => {
    if (voice.capabilities) refreshCache();
  }, [voice.capabilities, refreshCache]);

  usePushToTalk(ptt && talking, voice.setMicMuted);

  const needWhisper = localModels && !(cache?.whisper ?? false);
  const needKokoro = kokoroVoice && !(cache?.kokoro ?? false);
  const download = estimateDownload({ whisper: needWhisper, kokoro: needKokoro, gpu: gpu === true });
  const anyLocal = localModels || kokoroVoice;
  const removeModels = () => void clearModelCache().then(refreshCache);
  const holdProps = {
    onPointerDown: () => voice.setMicMuted(false),
    onPointerUp: () => voice.setMicMuted(true),
    onPointerLeave: () => voice.setMicMuted(true),
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) voice.setMicMuted(false);
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') voice.setMicMuted(true);
    },
  };

  return (
    <div className="chat__voice voice-controls">
      <div className="voice-controls__row">
        <PixelButton size="sm" variant={talking ? 'danger' : 'secondary'} onClick={() => (talking ? voice.stop() : void voice.start())} aria-pressed={talking}>
          {talking ? 'Stop talking' : `Talk to ${name}`}
        </PixelButton>
        {talking && (
          <label className="small">
            <input type="checkbox" checked={ptt} onChange={(e) => setPtt(e.target.checked)} /> Push to talk
          </label>
        )}
        {talking && ptt && (
          <PixelButton size="sm" variant={voice.micMuted ? 'secondary' : 'primary'} aria-pressed={!voice.micMuted} {...holdProps}>
            Hold to talk (or hold Space)
          </PixelButton>
        )}
        {talking && voice.capabilities?.listening !== false && (
          <span className="mic-level" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={voice.micMuted ? 0 : voice.micLevel}>
            <i style={{ width: `${Math.round((voice.micMuted ? 0 : voice.micLevel) * 100)}%` }} />
          </span>
        )}
      </div>

      <label className="small voice-controls__toggle">
        <input type="checkbox" checked={localModels} disabled={talking} onChange={(e) => onLocalModelsChange(e.target.checked)} /> Hear me with a private on-device model (Whisper)
      </label>
      <label className="small voice-controls__toggle">
        <input type="checkbox" checked={kokoroVoice} disabled={talking} onChange={(e) => onKokoroVoiceChange(e.target.checked)} /> Speak with the on-device voice (Kokoro, large download, slow on many computers)
      </label>

      {needWhisper || needKokoro ? (
        <p className="small voice-controls__note">
          First use downloads about {download.modelsMb} MB of voice models plus about {download.runtimeMb} MB of runtime files{gpu ? ' (GPU mode is on, which uses larger models)' : ''}. They stay on your device, in this browser&apos;s storage, so later visits start fast and work offline. Untick the boxes to use your browser&apos;s built-in voice instead, which needs no download.
        </p>
      ) : anyLocal ? (
        <p className="small voice-controls__note">
          The models you chose are saved on this device. Audio is processed in this browser and not uploaded.{' '}
          <button type="button" className="voice-link" disabled={talking} onClick={removeModels}>Remove downloaded models</button>
        </p>
      ) : null}
      {!localModels && (
        <p className="small voice-controls__note">
          Hearing uses your browser&apos;s built-in speech recognition. In Chrome and Edge that sends your audio to the browser vendor&apos;s service.
        </p>
      )}

      {loading && voice.progress && (
        <div className="voice-controls__progress">
          <label htmlFor="voice-progress" className="small">{voice.progress.label}: {Math.round(voice.progress.pct)}%</label>
          <progress id="voice-progress" max={100} value={Math.round(voice.progress.pct)} />
        </div>
      )}

      {voice.capabilities && (
        <p className="small voice-controls__engines" aria-live="polite">
          Hearing: {STT_LABEL[voice.capabilities.stt]}. Voice: {TTS_LABEL[voice.capabilities.tts]}.
          {!voice.capabilities.listening && ' The microphone is off for this session.'}
        </p>
      )}

      {voice.notices.length > 0 && (
        <ul className="voice-controls__notices" role="status">
          {voice.notices.map((n) => (
            <li key={n.message} className={`small voice-controls__notice voice-controls__notice--${n.level}`}>{n.message}</li>
          ))}
        </ul>
      )}
      {voice.error && <p className="err" role="alert">{voice.error.message}</p>}

      <VoiceMetricsPanel />
    </div>
  );
}
