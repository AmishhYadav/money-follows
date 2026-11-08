// The production headers in vercel.json must keep matching the app: the CSP pins the hash of the
// inline theme script in index.html, so editing that script without updating the hash would
// silently break first paint (and the theme) in production.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUPABASE_URL } from '@/config';

const root = new URL('..', import.meta.url);
const vercel = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8')) as {
  headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
};
const header = (source: string, key: string) => vercel.headers.find((h) => h.source === source)?.headers.find((h) => h.key === key)?.value;

describe('vercel.json', () => {
  const csp = header('/(.*)', 'Content-Security-Policy') ?? '';

  it('allows exactly the inline script in index.html', () => {
    const html = readFileSync(new URL('index.html', root), 'utf8');
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const body of scripts) {
      const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
      expect(csp).toContain(hash);
    }
    expect(csp).not.toContain("'unsafe-inline' 'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it('lets the app reach its own Supabase project over https and websockets', () => {
    const host = new URL(SUPABASE_URL).host;
    expect(csp).toContain(`https://${host}`);
    expect(csp).toContain(`wss://${host}`);
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('keeps share pages out of search engines', () => {
    expect(header('/s/(.*)', 'X-Robots-Tag')).toMatch(/noindex/);
  });
});
