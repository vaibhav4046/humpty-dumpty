import { useHealth } from '../hooks/useHealth';
import { emailIsOff } from '../components/chrome/status';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { PixelTag } from '../pixel/ui/PixelTag';

export function DocsPage() {
  const h = useHealth();
  const noMail = emailIsOff(h);

  return (
    <PixelPanel title="How it works" titleAs="p" tone="glass" className="prose">
      <h1>How Humpty &amp; Dumpty works</h1>
      <h2>What this is</h2>
      <p>
        A standalone, open-source rebuild of the <em>behaviour</em> that Jack &amp; Jill publicly describes: a candidate agent (Humpty), a hiring agent (Dumpty) and a consent-based introduction between them.
        It was written from public pages only. No code or assets were copied, and the authenticated product was not inspected.
      </p>

      <h2>Live status of this server</h2>
      {h ? (
        <div className="chips">
          <PixelTag tone={h.llm.available ? 'good' : 'warn'}>LLM: {h.llm.available ? `${h.llm.provider}/${h.llm.model}` : 'offline brain'}</PixelTag>
          <PixelTag tone="info">{h.jobs} jobs</PixelTag>
          <PixelTag tone="info">{h.candidates} {h.demoMode === false ? 'candidates' : 'demo candidates'}</PixelTag>
          <PixelTag tone={noMail ? 'warn' : 'info'}>email: {noMail ? 'not sent (Outbox only)' : 'configured'}</PixelTag>
          <PixelTag tone={h.embeddings.available ? 'good' : 'neutral'}>embeddings: {h.embeddings.available === null ? 'not used yet' : h.embeddings.available ? 'on' : 'off'}</PixelTag>
        </div>
      ) : <p className="muted">Server not reachable.</p>}

      <h2>Matching</h2>
      <table>
        <tbody>
          <tr><th>Jobs for a candidate</th><td>skills 36%, semantic 20%, seniority 14%, location 10%, salary 10%, goals 10%. Dealbreaker penalty, thumbs up/down nudges.</td></tr>
          <tr><th>Candidates for a role</th><td>weighted criteria + brief skill coverage + seniority/location/pay. A failed must-have caps the fit at Partial.</td></tr>
          <tr><th>Fit labels</th><td>Excellent ≥ 82, Strong ≥ 68, Good ≥ 52, otherwise Partial.</td></tr>
          <tr><th>Fairness</th><td>Names are never read. Blind mode hides them. The fairness check shuffles names and reports the maximum score change (should be 0).</td></tr>
        </tbody>
      </table>

      <h2>Consent rule</h2>
      <p>Dumpty requests an intro. Humpty asks the candidate. Only after a yes are contact details shared, by email in the Outbox{noMail ? '' : ' and delivered by email'}. Demo candidates are answered by a simulated Humpty after a short delay.</p>

      <h2>Voice</h2>
      <ul>
        <li><strong>VAD:</strong> Silero VAD (ONNX, in the browser).</li>
        <li><strong>Turn detection:</strong> a heuristic end-of-turn detector (silence window adapted to what was said and what was asked). It is not a trained model, and it has a plug-in interface if you want to swap one in.</li>
        <li><strong>STT:</strong> Whisper in a web worker, or the browser&apos;s built-in recogniser.</li>
        <li><strong>TTS:</strong> Kokoro (local model) or the browser voice. Reply text streams into TTS sentence by sentence.</li>
        <li><strong>Barge-in:</strong> speak while the agent talks and it stops.</li>
      </ul>

      <h2>Run it</h2>
      <pre>{`npm install
npm run dev            # server :8787, web :5173
HD_LLM=off npm run dev # no model, offline brain only
# optional: ollama pull qwen3.5:4b   (HD_LLM_MODEL to change)`}</pre>

      <h2>Honest limits</h2>
      <ul>
        <li>Seed jobs and candidates are synthetic. Live jobs come from public Remotive and Arbeitnow feeds when enabled.</li>
        <li>The offline brain is a rules-based interviewer. It is solid for structured answers and weak on nuance. An LLM improves replies and extraction.</li>
        <li>Salary benchmarks are computed from the local job corpus and are directional only.</li>
        <li>{noMail ? 'This server does not send email: messages and reset links stay in the Outbox.' : 'Emails are kept in the Outbox and, when the operator has set up mail delivery, also sent. Delivery was only tested against a local fake mail server.'}</li>
      </ul>
    </PixelPanel>
  );
}
