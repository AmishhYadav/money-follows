import { describe, expect, it } from 'vitest';
import { b64url, encrypt, generateVapidKeys, importEcdhKeys, unb64url, vapidHeader } from '../supabase/functions/_shared/webpush.ts';

// RFC 8291, Appendix A.
const V = {
  plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  header: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

describe('web push encryption', () => {
  it('matches the RFC 8291 test vector byte for byte', async () => {
    const serverKeys = await importEcdhKeys(V.asPublic, V.asPrivate);
    const out = await encrypt(unb64url(V.plaintext), V.uaPublic, V.auth, { salt: unb64url(V.salt), serverKeys });
    const header = unb64url(V.header);
    expect(out.length).toBe(86 + unb64url(V.ciphertext).length);
    expect(b64url(out.slice(0, 86))).toBe(b64url(header));
    expect(b64url(out.slice(86))).toBe(V.ciphertext);
  });

  it('signs a verifiable VAPID JWT', async () => {
    const keys = await generateVapidKeys();
    const header = await vapidHeader('https://web.push.apple.com/abc123', keys, 'https://money-follows.example');
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, h, c, sig, k] = m!;
    expect(k).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(unb64url(c)));
    expect(claims.aud).toBe('https://web.push.apple.com');
    expect(claims.sub).toBe('https://money-follows.example');
    const pub = await crypto.subtle.importKey('raw', unb64url(k) as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pub,
      unb64url(sig) as BufferSource,
      new TextEncoder().encode(`${h}.${c}`),
    );
    expect(valid).toBe(true);
  });
});
