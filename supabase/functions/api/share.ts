// The public balance page's data: see shareserve.ts for the route, the rules and the queries.

import { adminClient, preflight, serverError } from '../_shared/server.ts';
import { serveShare } from './shareserve.ts';

export async function handleShare(req: Request): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    return await serveShare(req, adminClient(), new Date());
  } catch (err) {
    return serverError('share', err);
  }
}
