import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatEvent, ChatMessage } from '../../../shared/types';
import { streamChat } from '../api';

/** Tiny push-based async iterable: SSE deltas go in, the voice engine reads sentences out. */
export class TextQueue implements AsyncIterable<string> {
  private items: string[] = [];
  private waiters: Array<(r: IteratorResult<string>) => void> = [];
  private closed = false;

  push(t: string): void {
    if (this.closed) return;
    const w = this.waiters.shift();
    if (w) w({ value: t, done: false });
    else this.items.push(t);
  }

  close(): void {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<string> {
    return {
      next: () => {
        const v = this.items.shift();
        if (v !== undefined) return Promise.resolve({ value: v, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((res) => this.waiters.push(res));
      },
    };
  }
}

export interface AgentChatOptions<P> {
  /** POST endpoint, e.g. /api/humpty/chat */
  path: string;
  /** extra body fields, e.g. { roleId } */
  extra?: Record<string, unknown>;
  initial: ChatMessage[];
  onEvent?: (e: ChatEvent) => void;
  /** called with a live stream of the reply text so TTS can start on the first sentence */
  onReplyStream?: (stream: AsyncIterable<string>) => void;
  onReplyDone?: (text: string) => void;
  _phantom?: P;
}

export interface AgentChat {
  messages: ChatMessage[];
  streaming: boolean;
  error: string | null;
  send(text: string): Promise<void>;
  reset(messages: ChatMessage[]): void;
}

export function useAgentChat<P = unknown>(opts: AgentChatOptions<P>): AgentChat {
  const [messages, setMessages] = useState<ChatMessage[]>(opts.initial);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const busy = useRef(false);

  useEffect(() => { setMessages(opts.initial); }, [opts.initial]);

  const send = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || busy.current) return;
    busy.current = true;
    setStreaming(true);
    setError(null);
    const now = Date.now();
    setMessages((m) => [...m, { id: `u${now}`, role: 'user', text, ts: now }, { id: `a${now}`, role: 'agent', text: '', ts: now }]);
    const queue = new TextQueue();
    optsRef.current.onReplyStream?.(queue);
    let full = '';
    try {
      await streamChat(optsRef.current.path, { ...optsRef.current.extra, text }, (e) => {
        optsRef.current.onEvent?.(e);
        if (e.type === 'delta') {
          full += e.text;
          queue.push(e.text);
          setMessages((m) => m.map((x) => (x.id === `a${now}` ? { ...x, text: full } : x)));
        } else if (e.type === 'error') {
          setError(e.message);
        }
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'chat failed');
    } finally {
      queue.close();
      busy.current = false;
      setStreaming(false);
      optsRef.current.onReplyDone?.(full);
    }
  }, []);

  return { messages, streaming, error, send, reset: setMessages };
}
