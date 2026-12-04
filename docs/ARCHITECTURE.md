# Humpty & Dumpty — architecture

Open-source rebuild of the *public behaviour* of a two-sided AI recruiting marketplace
(candidate agent + hiring agent, consent-based intros), re-skinned as **Humpty & Dumpty in Pixel World**.
No proprietary code or assets are copied; behaviour is reconstructed from public docs, pricing and marketing pages.

| Reference product | Here | Role |
|---|---|---|
| Jack (candidate agent) | **Humpty** (the egg who sits on the wall) | Voice/text career interview, profile, job matches, mock interview, salary, tracker |
| Jill (hiring agent) | **Dumpty** (the tall egg in the top hat) | Hiring brief, calibration, candidate search, pipeline, intros |
| "Put it back together again" | tagline | |

## Stack (all free / open source)

- **Server**: Node 24, Hono, `node:sqlite`, zod. No build step (native TS type-stripping).
- **LLM**: any OpenAI-compatible endpoint (Ollama default `qwen3.5:4b`, llama.cpp, LM Studio, Groq…). Built-in deterministic offline brain so everything works with zero models.
- **Embeddings**: Ollama `all-minilm` (optional) → semantic score; falls back to TF-IDF cosine.
- **Web**: Vite + React 19 + TypeScript, canvas pixel world, pixel UI kit.
- **Voice (in browser, private)**: Silero VAD (`@ricky0123/vad-web`), Whisper (`@huggingface/transformers`) or Web Speech for STT, Kokoro (`kokoro-js`) or `speechSynthesis` for TTS, custom semantic turn detector + barge-in.

## Layout

```
shared/types.ts      contract (server+web)
server/src/          db, auth, matching, brain (LLM+offline), api routes, scheduler, outbox, webhooks
web/src/voice/       VoiceEngine + TurnDetector (owned by voice agent)
web/src/pixel/       sprites, PixelWorld canvas, UI kit (owned by pixel agent)
web/src/pages/       app pages
```

## Voice module contract (`web/src/voice/index.ts`)

```ts
export type VoiceState = 'idle'|'loading'|'listening'|'user_speaking'|'thinking'|'agent_speaking';
export interface VoiceOptions { stt: 'whisper'|'browser'; tts: 'browser'|'kokoro'; lang?: string }
export interface VoiceEvents {
  onState(s: VoiceState): void;
  onInterim?(text: string): void;       // best-effort live text
  onTranscript(text: string): void;     // final text of one completed user turn
  onMicLevel?(v: number): void;         // 0..1
  onSpeakLevel?(v: number): void;       // 0..1 (drives sprite mouth)
  onProgress?(label: string, pct: number): void; // model downloads
  onError(e: Error): void;
}
export class VoiceEngine {
  constructor(opts: VoiceOptions, events: VoiceEvents);
  start(): Promise<void>;               // mic + VAD + load models
  stop(): void;
  speak(text: string | AsyncIterable<string>): Promise<void>; // sentence-chunked, cancellable
  interrupt(): void;                    // stop TTS now (barge-in calls this)
  setThinking(on: boolean): void;
}
export class TurnDetector { /* pure, unit-tested end-of-turn logic */ }
```

## Pixel module contract (`web/src/pixel/index.ts`)

```tsx
<PixelWorld scene="meadow|office|night" />          // fixed full-bleed canvas background, 320x180 logical scaled up, pixelated
<Sprite who="humpty|dumpty" state="idle|listening|thinking|talking|happy|sleepy" mouth={0..1} scale={n} />
// UI kit: PixelButton, PixelPanel, PixelTag, PixelMeter, PixelInput, PixelTextarea, PixelDialog, PixelAvatar, PixelTabs, PixelToast
// tokens: web/src/styles/pixel.css (CSS vars, fonts bundled locally, no CDN)
```

## Domain flows

1. **Humpty interview** → `POST /api/chat/humpty` (SSE) → profile extracted incrementally → `/api/matches` (jobs ranked, "93% · reasons · gaps") → intro opt-in.
2. **Dumpty brief** → `POST /api/chat/dumpty` with `roleId` → HiringBrief (versioned, restorable) → `/api/roles/:id/candidates` (fit labels Excellent/Strong/Good/Partial, criteria scores) → save/pass (feeds ranking weights) → Request intro → Dumpty messages candidate's Humpty → candidate pitch (never the brief) → yes/no → intro email in Outbox. No contact info shared unless both opt in.
3. **Daily scheduler**: each active role & candidate gets a digest in the outbox.
4. **Integrations**: outbound webhooks on pipeline events and an optional Slack incoming-webhook. There is no inbound ATS write endpoint: ATS data flows in only by reading public job boards.
5. **Fairness**: blind mode hides names; matching never uses name/age/gender; bias audit endpoint.
