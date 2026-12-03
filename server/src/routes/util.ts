import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';
import type { ChatEvent } from '../../../shared/types.ts';

export class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 429;
  constructor(status: 400 | 401 | 403 | 404 | 409 | 429, message: string) {
    super(message);
    this.status = status;
  }
}

export async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid JSON body');
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

export function sse(c: Context, gen: AsyncGenerator<ChatEvent>): Response {
  return streamSSE(c, async (stream) => {
    try {
      for await (const ev of gen) await stream.writeSSE({ data: JSON.stringify(ev) });
    } catch (e) {
      await stream.writeSSE({ data: JSON.stringify({ type: 'error', message: e instanceof Error ? e.message : 'failed' } satisfies ChatEvent) });
    }
  });
}
