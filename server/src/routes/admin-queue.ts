import { Hono } from 'hono';
import { z } from 'zod';
import { requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { decideReview, listReviews } from '../claims.review.ts';
import type { ReviewStatus } from '../claims.review.ts';
import type { Db } from '../db.ts';
import * as repo from '../repo.ts';
import { isAdmin } from '../settings.ts';
import { HttpError, body } from './util.ts';

const decision = z.object({ note: z.string().max(300).optional() }).default({});
const STATUSES: ReviewStatus[] = ['pending', 'approved', 'rejected'];

/** Admin queue for domain claims the name check refused. Mounted under /api. The people who asked can read their own requests at GET /api/boards/reviews. */
export function adminQueueRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();

  r.get('/boards/reviews', requireUser(db), (c) => {
    const me = c.get('user').id;
    return c.json({ reviews: listReviews(db).filter((x) => x.user_id === me).map(({ user_email: _e, user_name: _n, ...rest }) => rest) });
  });

  r.get('/admin/domain-reviews', requireUser(db), (c) => {
    if (!isAdmin(db, c.get('user'))) throw new HttpError(403, 'only the server admin can do this');
    const q = c.req.query('status');
    if (q && !STATUSES.includes(q as ReviewStatus)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`);
    return c.json({ reviews: listReviews(db, (q as ReviewStatus | undefined) ?? 'pending') });
  });

  const decide = (approve: boolean) => async (c: import('hono').Context<AuthEnv>): Promise<Response> => {
    const admin = c.get('user');
    if (!isAdmin(db, admin)) throw new HttpError(403, 'only the server admin can do this');
    const { note } = await body(c, decision);
    const res = decideReview(db, c.req.param('id') as string, admin.id, approve, note ?? '');
    if (!res) throw new HttpError(404, 'review not found');
    if (!res.changed) throw new HttpError(409, `this request was already ${res.review.status}`);
    const asker = db.get<{ id: string; email: string }>('SELECT id, email FROM users WHERE id = ?', res.review.user_id);
    if (asker) {
      const what = `${res.review.domain} for ${res.review.company || `${res.review.provider}:${res.review.token}`}`;
      repo.sendMail(db, asker.id, asker.email, approve ? `Approved: ${res.review.domain}` : `Not approved: ${res.review.domain}`,
        approve
          ? `Dumpty here. The server admin approved ${what}. Add the board again to continue. You still have to prove you control the domain (a DNS TXT record or a well-known file) before the company counts as claimed.${note ? `\n\nNote from the admin: ${note}` : ''}`
          : `Dumpty here. The server admin did not approve ${what}.${note ? `\n\nNote from the admin: ${note}` : ''}\n\nIf the domain is right, ask the admin directly or use the company's main domain.`, 'system');
    }
    return c.json({ review: res.review });
  };
  r.post('/admin/domain-reviews/:id/approve', requireUser(db), decide(true));
  r.post('/admin/domain-reviews/:id/reject', requireUser(db), decide(false));

  return r;
}
