import { useEffect, useState } from 'react';
import { api } from '../api';

/** One honest line when no AI model is connected, so scripted-feeling replies are explained, not mysterious. */
export function BrainNote() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let alive = true;
    api.health().then((h) => { if (alive) setOffline(h.llm.provider === 'off' || h.llm.available === false); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!offline) return null;
  return (
    <p className="small muted" role="note">
      No AI model is connected, so replies come from the built-in brain. It handles structured answers well. Connect Ollama or any OpenAI-compatible model for fuller conversation (see How it works).
    </p>
  );
}
