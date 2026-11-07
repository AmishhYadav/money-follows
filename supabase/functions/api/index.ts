// Money Follows API: one Edge Function, routed by path. It runs with verify_jwt=false, so
// every route authenticates its own callers.
//   /functions/v1/api/account     first-run owner account; erase data / delete account
//   /functions/v1/api/push        VAPID public key, subscribe, unsubscribe, test notification
//   /functions/v1/api/tick        every-minute scheduler (pg_cron, shared secret header)
//   /functions/v1/api/mcp/<key>   Claude custom connector (wave H)
//   /functions/v1/api/share/<t>   read-only balance pages for friends, public (wave D)
//   /functions/v1/api/capture/…   Shortcuts and SMS capture (wave G)

import { corsHeaders, json } from '../_shared/server.ts';
import { handleAccount } from './account.ts';
import { handlePush } from './push.ts';
import { handleShare } from './share.ts';
import { handleTick } from './tick.ts';
import { handleMcp } from './mcp.ts';
import { handleCapture } from './capture.ts';

type Handler = (req: Request) => Promise<Response>;

const routes: Record<string, Handler> = {
  account: handleAccount,
  push: handlePush,
  share: handleShare,
  tick: handleTick,
  mcp: handleMcp,
  capture: handleCapture,
};

Deno.serve((req) => {
  if (req.method === 'OPTIONS') return Promise.resolve(new Response(null, { status: 204, headers: corsHeaders }));

  // The route is the segment right after the function name, so a share token or connector
  // key that happens to spell "push" can never hijack the routing.
  const segments = new URL(req.url).pathname.split('/').filter(Boolean);
  const route = segments[segments.lastIndexOf('api') + 1] ?? '';

  if (Object.hasOwn(routes, route)) return routes[route](req);
  return Promise.resolve(json({ service: 'money-follows', routes: Object.keys(routes) }, { status: 404 }));
});
