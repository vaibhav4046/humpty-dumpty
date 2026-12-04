# Voice

Talk to Humpty or Dumpty instead of typing. The code is in `web/src/voice` and the controls are `web/src/voice/ui/VoiceControls.tsx` (used by `AgentChatPanel`). This page says what is built, what is tested, and what is not proven yet. Read the three status sections before quoting any claim from it.

## The short version

- Everything runs in the browser. Speech recognition, voice activity detection and the voice can all be on-device models, so audio does not need to leave the machine.
- Every engine has a fallback, and the loop degrades instead of failing: on-device model, then the browser's built-in engine, then plain text.
- **The roadmap target (end of speech to first audio under 1.5 s) is not met on the one machine measured so far**, and a real-microphone run has not happened. See "Measured so far".

## How a turn works

```
mic -> Silero VAD (speech start/end, barge-in) -> Whisper | Web Speech -> end-of-turn detector -> app text
app text -> /api/{humpty,dumpty}/chat (SSE, `delta` events) -> sentence splitter -> Kokoro | speechSynthesis -> speaker
```

- The chat endpoints already stream (`server/src/routes/util.ts` `sse`, `delta` events, token by token from the model, or the offline brain's text in pieces). `useAgentChat` pushes each delta into a `TextQueue`; `VoiceEngine.speak(stream)` splits it into sentences and speaks the first one as soon as it is complete. The first chunk of a reply may also end at a comma once it is 45 characters long (`SentenceSplitter(eagerFirst)`), so audio can start before the first full stop.
- `speak(text)` with a whole string works the same way for non-streamed replies.
- The decision logic (turn taking, barge-in) lives in the pure `stateMachine.ts` and `turnDetector.ts` and is unit tested.

### Fallback chains

| Step | Chain | When it steps down |
|---|---|---|
| Hearing | Whisper tiny.en on WASM (WebGPU only if opted in) -> browser `SpeechRecognition` -> none (you type) | model fails to load or download, offline with no saved model, runtime error |
| Voice | browser `speechSynthesis` by default. If the user opts in to Kokoro: Kokoro (WASM q8; WebGPU only if opted in) -> browser `speechSynthesis` -> none (replies stay text) | same |
| Microphone | mic + VAD -> no mic (replies are still spoken, you type) | permission denied, no device, device busy, not https, VAD fails to start |

Each step down shows a plain-language notice in the controls (for example "Microphone access is blocked. Allow it in the address bar and press Talk again. Typing still works"). `useVoice().capabilities` says what is actually live (`stt`, `tts`, `listening`, `aec`), and the controls print it.

Two checkboxes under the Talk button, both remembered on the device:

- "Hear me with a private on-device model (Whisper)" (`hd:voice:localModels`, default on, default off on data-saver or 2g/3g connections). This is the opt-out: off means the browser's own speech recognition, with no download.
- "Speak with the on-device voice (Kokoro...)" (`hd:voice:kokoroVoice`, default **off**). Kokoro was slower than real time on the one machine measured, so it is an opt-in upgrade and the default voice is the browser's.

**WebGPU is opt-in** (`localStorage.setItem('hd:voice:gpu', '1')`, then reload). See "Measured so far" for why.

### Barge-in

While the agent speaks, Silero VAD keeps listening. Speech that lasts 250 ms (400 ms when the browser does not confirm echo cancellation) after a short echo guard cancels the speaker: current audio stops, synthesis in flight is dropped, queued sentences and the token stream are closed, and the state becomes `user_speaking` so the interrupting speech is transcribed as the next turn. The time from "VAD heard speech" to "audio stopped" is recorded (`bargeIns`).

## Where files come from, and whether that works in a production build

| Asset | Source at run time | Resolved by |
|---|---|---|
| Silero VAD model, worklet, onnxruntime wasm for the VAD | same origin, `/vad/` | `web/public/vad` (copied from node_modules by `web/scripts/copy-voice-assets.mjs`), URL from `import.meta.env.BASE_URL` in `assets.ts` |
| onnxruntime wasm for Whisper and for Kokoro | same origin, `/vad/ort-hf/`, `/vad/ort-kokoro/` | same, set as `wasmPaths` inside each worker |
| Whisper and Kokoro workers | bundled by Vite from `new URL('./x.worker.ts', import.meta.url)` | Vite (hashed files in `dist/assets`, base path applied) |
| Model weights (`Xenova/whisper-tiny.en`, `onnx-community/Kokoro-82M-v1.0-ONNX`, one voice file) | `huggingface.co`, then Cache Storage (`transformers-cache`, `kokoro-voices`) | transformers.js |

No CDN is used for code. Only model weights come from Hugging Face.

Checked (reading config and the existing `web/dist`, plus requests against the running server serving that `dist`): the production build contains `whisper.worker-*.js` and `kokoro.worker-*.js`, every `/vad/...` file is served with a correct content type (`.mjs` as `text/javascript`, `.wasm` as `application/wasm`), and the server sets no Content-Security-Policy that would block workers, wasm, or the Hugging Face fetches. `permissions-policy` allows the microphone for the page itself (`microphone=(self)`).

Things to know:

- The assets are resolved from `BASE_URL`, so a non-root Vite `base` works for the VAD and wasm files. The workers' own URLs are rewritten by Vite.
- `web/vite.config.ts` does not set `worker.format: 'es'` or load `web/scripts/vite-voice-plugin.mjs`, and it lists `@ricky0123/vad-web` under `optimizeDeps.exclude` (the voice-lab config includes it instead). The production build works anyway (the dist above has both workers). In `vite dev` on the main config, loading the `/vad/*.mjs` wasm glue is likely to fail with Vite's "?import" refusal for files in `public/`; `voice-lab/vite.config.ts` is the config that was exercised in a browser. Not changed here, because it is outside the voice folder; it is a two-line change if dev voice is needed.
- `dist/assets` also holds two onnxruntime wasm files (27 MB and 22 MB) that transformers.js emits from its own default paths. The voice code points at `/vad/...` instead, so they are never requested. They only add weight to the image.
- The server does not compress responses (checked with `Accept-Encoding: gzip`: 26.9 MB wasm served as 26.9 MB). On a host in front that compresses `application/wasm` this is fine; otherwise the runtime files are a big part of the first-use cost.
- onnxruntime-web runs single-threaded because the page is not cross-origin isolated (`crossOriginIsolated` was `false` in the test browser). Serving the app with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` would enable threads, but it also affects every embedded resource, so it needs its own decision. It was not tried.

## First use: download notice, progress, caching

- The controls show, before anything is downloaded: "First use downloads about N MB of voice models plus about M MB of runtime files. They stay on your device, in this browser's storage..." with the opt-out checkbox right above it. Only the models that are chosen and not yet saved are counted. Sizes are in `modelInfo.ts`, measured from the Hugging Face file listing and `web/public/vad`: Whisper tiny.en 39 MB plus about 44 MB of runtime files (VAD and Whisper's wasm); Kokoro adds 89 MB plus 11 MB. With the GPU opt-in the models are 197 MB (Whisper) and 311 MB (Kokoro).
- A labelled `<progress>` shows the model being fetched. After the first load, `getCacheStatus()` (`cache.ts`) reads Cache Storage, and the notice changes to "The voice models are saved on this device" with a "Remove downloaded models" button (`clearModelCache()`).
- After a successful load the engine asks the browser to keep the storage (`navigator.storage.persist()`), best effort.
- Offline: if the network is down and a model is not saved, the engine does not try to download. It goes straight to the browser engine with an "offline" notice. If the model is saved, it loads from Cache Storage with no network.

## Permissions and error states

Handled in `errors.ts` and `engine.ts`, each with a message that says what to do and that typing still works: microphone blocked, no microphone, microphone busy, page not on https/localhost, no `getUserMedia`, no speech recognition in the browser, no speech synthesis, model download failed, offline without a saved model, VAD failed to start, a Whisper run failing mid-session. `start()` only rejects for unexpected errors.

## Latency numbers in a real session

Every spoken turn is timed in memory (`metrics.ts`). Nothing is sent anywhere.

| Field | From | To |
|---|---|---|
| `endpointMs` | last VAD speech end | final text handed to the app (speech recognition plus the deliberate end-of-turn wait) |
| `replyMs` | final text | first reply token reached the voice engine (network, server, model) |
| `ttsMs` | first token | first sentence synthesized and handed to the speaker (waits for a full sentence or the eager clause) |
| `totalMs` | last VAD speech end | first audio scheduled (the roadmap number) |

Read them from the console of a real session: `window.__hdVoiceMetrics.turns`, `.summary()` (n, min, median, p95, max), `.bargeIns`, `.clear()`. There is also a collapsed "Voice timings (ms)" panel under the Talk button. `summary().outputLatencyMs` is the browser's reported audio output delay (`AudioContext.baseLatency + outputLatency`); it is not inside `totalMs`, add it when quoting "to the ear". `totalMs` stops at "audio handed to the speaker", so it undercounts the real delay by that amount and, for the browser voice, by the engine's own start-up time.

## Accessibility

- The conversation log is `role="log"` with `aria-live="polite"` and `aria-busy` while a reply streams, so a screen reader reads the finished reply once. The live partial transcript is an `aria-live` region.
- The state ("mic off", "loading voice models", "listening", "hearing you", "thinking", "speaking (talk to interrupt)") is visible text in a `role="status"` element, not only the sprite.
- Notices are in a `role="status"` list, errors in `role="alert"`, the mic level is a `role="meter"`, the download is a labelled `<progress>`.
- Keyboard: the Talk button is a normal toggle button (`aria-pressed`). "Push to talk" (off by default) mutes the microphone until you hold Space (when focus is not in a field or on a button) or hold the on-screen "Hold to talk" button with pointer, Space or Enter. It is opt-in so it never takes over Space (WCAG 2.1.4).
- Reduced motion: the level bar transition is turned off under `prefers-reduced-motion`.

## Implemented and unit tested (`cd web && npx vitest run src/voice`)

118 tests pass. New in this pass, with mocks for the microphone, VAD, models and audio (no real audio, no real mic):

- `engine.test.ts`: mic denied still resolves and replies are spoken; no recognition and no speech output means text-only and `speak()` drains the stream; VAD failure degrades with a notice; capabilities are reported; stop/restart releases everything; a spoken turn is timed end to end with an injected clock; user speech during agent speech cancels the speaker and records the stop time; typed replies leave no timing; push-to-talk mute is applied and survives start.
- `engineLoaders.test.ts`: the Whisper -> browser -> none and Kokoro -> browser -> none chains, including offline-with-and-without-a-saved-model.
- `metrics.test.ts`, `errors.test.ts` (error messages, the localStorage preference, size estimates), and eager-first-clause cases in `sentence.test.ts`.
- Already present: `stateMachine.test.ts` (barge-in confirmation, sustain window, misfire, echo guard), `tts/pipeline.test.ts` (cancel drops the queue and the token stream, first sentence starts before the stream ends), `turnDetector.test.ts`.

## Verified in a browser without audio (2026-12-04)

Chrome-based browser (Claude desktop build, Chrome 156) on Windows, Intel Gen-12LP integrated GPU, reached over localhost. No microphone was opened and nothing was played. The Talk button was never pressed.

- The Humpty page renders the new controls, the opt-out checkbox flips the notice and the stored preference, and `window.__hdVoiceMetrics` exists. Timings recorded by calling the recorder directly show up in the panel table (this checks the display, not the engine).
- `WhisperStt` loaded `Xenova/whisper-tiny.en` on WASM in a real worker from Hugging Face with the wasm files served from `/vad/ort-hf/`, and transcribed the 12-second `voice-lab/fixtures/test1.wav` (decoded in an `OfflineAudioContext`, not played) correctly: "Hello, my name is Sam and I am a senior back-end engineer in London."
- `WhisperStt` also loaded `onnx-community/whisper-base.en` on WebGPU (the previous default) and produced the same text.
- Kokoro loaded in its worker on both WASM and WebGPU and generated audio buffers (not played) for three sentences each.
- The Whisper worker from the existing production build (`web/dist/assets/whisper.worker-*.js`, built before the changes on this page; the workers themselves did not change), served by the real Hono server, loaded `whisper-tiny.en` on WASM using the wasm files from `/vad/ort-hf/`. The built Kokoro worker was not loaded.
- `getCacheStatus()` reported the models as saved after loading, and the files appear under `transformers-cache`.

## Measured so far (one machine, indicative)

One laptop with an Intel integrated GPU, other work running on it at the same time, a home connection of about 1 MB/s to Hugging Face, no cross-origin isolation (single-threaded wasm). These are not the "6 GB laptop GPU" or phone from the roadmap.

| What | Result |
|---|---|
| Whisper tiny.en, WASM: load, cold download of 39 MB | 7 s here (fast local cache path for the wasm; the model came from Hugging Face) |
| Whisper tiny.en, WASM: one 12 s clip, repeated | 2.0 s, then 1.7 s, 1.4 s |
| Whisper base.en, WebGPU (fp32 encoder, q4 decoder): cold load of 197 MB | 181 s on this connection |
| Whisper base.en, WebGPU: the same 12 s clip, repeated | 10.2 s, then 6.1 s, 6.0 s |
| Kokoro q8, WASM: cold load of 89 MB | 112 s on this connection |
| Kokoro q8, WASM: time to synthesize one sentence (2.5 s of audio) | 20.9 s, then 10.3 s on repeat |
| Kokoro q8, WASM: a 4.2 s sentence | 21.4 s, then 18.0 s |
| Kokoro q8, WASM: "Hello!" (1.4 s of audio) | 5.1 s, then 15.7 s |
| Kokoro fp32, WebGPU: cold load of 311 MB | 99 s |
| Kokoro fp32, WebGPU: 2.5 s sentence | 12.9 s (first), then 3.9 s |
| Kokoro fp32, WebGPU: 4.2 s sentence | 6.7 s, then 6.4 s |
| Kokoro fp32, WebGPU: "Hello!" (1.4 s of audio) | 3.4 s, then 2.2 s |

What this says:

- **Whisper on the CPU path is workable but eats most of the budget.** About 1.4 to 2 s per segment (the Whisper encoder always processes a 30 s window, so a short utterance costs about the same as a long one). Add the VAD's 320 ms redemption and the end-of-turn wait before it, then the model, then the voice.
- **Whisper on WebGPU, as configured, is about four times slower than WASM tiny on this GPU and a five times bigger download.** That is why WebGPU is now opt-in and the CPU path is the default. A discrete GPU may reverse this; it was not tested.
- **Kokoro on single-threaded WASM is slower than real time on this machine** (10 to 21 s for a 2.5 to 4 s sentence), so the on-device voice cannot reach a 1.5 s first-audio target here. The numbers are noisy (the machine was busy), but not noisy enough to change that conclusion. On WebGPU it is several times faster than on WASM but still slower than real time (about 1.5 s of compute per second of audio once warm, after a 13 s first call), so it does not reach the target on this GPU either.
- A model that is too slow does not break the loop, but the first reply would start many seconds late. That is why the browser voice is the default and Kokoro is an opt-in checkbox.
- The "under 1.5 seconds from end of speech to first audio" roadmap line is therefore **not met and not yet measurable end to end**, because the full loop with a real microphone was not run.

## NOT verified

- Real microphone capture, real speaker output, echo cancellation, and the sound quality of any voice. No audio was played or recorded in any test.
- The full loop on hardware: speech end to first audio with a real person talking, and whether barge-in feels right with speakers (as opposed to the state machine tests and the mocked engine tests).
- WebGPU on a discrete GPU, any phone or tablet, Safari, Firefox, and the 6 GB laptop in the roadmap.
- Browser `SpeechRecognition` and `speechSynthesis` behaviour (only the code path and the fallback logic are tested, with mocks).
- Whether the on-device models behave the same under a non-root `base`, behind Render's proxy, or with the compression and threading changes above.
- Push-to-talk by hand with a keyboard, and any screen reader.
- Whisper accuracy beyond one clean 12 second clip, in noise or with accents.

## What to do next (suggested order)

1. Run a real session on the target laptop and read `window.__hdVoiceMetrics.summary()`; that is the number to publish.
2. Keep the browser voice as the default until Kokoro synthesizes faster than real time on a device (it does not on the Intel iGPU measured).
3. Try cross-origin isolation (threads) and compressed wasm; both attack the CPU path directly.
4. Try Kokoro and Whisper on a discrete GPU with `hd:voice:gpu` set.
