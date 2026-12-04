/** Turns browser/model failures into messages a user can act on. Pure apart from reading two browser flags. */
import type { VoiceErrorKind, VoiceNotice } from './types';

const errName = (e: unknown): string => (e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '');
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const isSecure = (): boolean => (typeof isSecureContext === 'boolean' ? isSecureContext : true);
const isOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

export const makeNotice = (level: VoiceNotice['level'], kind: VoiceErrorKind, message: string): VoiceNotice => ({ level, kind, message });

/** getUserMedia / AudioContext failures. */
export function describeMicError(e: unknown, secureContext: boolean = isSecure()): VoiceNotice {
  const name = errName(e);
  if (!secureContext) {
    return makeNotice('warn', 'insecure-context', 'The microphone only works on https or localhost. Typing still works.');
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return makeNotice(
      'warn',
      'mic-denied',
      'Microphone access is blocked. Allow it in the address bar (the lock icon) and press Talk again. Typing still works, and replies can still be spoken.',
    );
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
    return makeNotice('warn', 'mic-missing', 'No microphone was found. Plug one in and press Talk again. Typing still works.');
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return makeNotice('warn', 'mic-busy', 'The microphone is in use by another app. Close it there and press Talk again. Typing still works.');
  }
  if (/getUserMedia/.test(errText(e))) {
    return makeNotice('warn', 'mic-unsupported', 'This browser cannot open a microphone. Typing still works.');
  }
  return makeNotice('warn', 'unknown', `The microphone could not be opened (${errText(e)}). Typing still works.`);
}

/** A voice model failed to download or start. `fallback` finishes the sentence, e.g. "the browser voice is used instead". */
export function describeModelError(what: 'speech recognition' | 'voice', fallback: string, e: unknown, online: boolean = isOnline()): VoiceNotice {
  if (!online) {
    return makeNotice('warn', 'offline', `You are offline and the ${what} model is not saved on this device yet, so ${fallback}.`);
  }
  return makeNotice('warn', 'model-load', `The on-device ${what} model could not load (${errText(e)}), so ${fallback}.`);
}

/** Notice for the case where the model is not cached and there is no network, decided before trying to download. */
export const offlineNotice = (what: 'speech recognition' | 'voice', fallback: string): VoiceNotice => describeModelError(what, fallback, null, false);
