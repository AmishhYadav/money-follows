import { beforeEach, describe, expect, it } from 'vitest';
import {
  attemptPasscode,
  clearLockState,
  disablePasscode,
  enablePasscode,
  hashPasscode,
  isValidPin,
  lockoutDelayMs,
  setRelockMinutes,
  shouldShowCover,
  shouldRelock,
  useLockStore,
  verifyPasscode,
} from '../src/features/lock/passcode';
import { fromBase64Url, toBase64Url } from '../src/features/lock/webauthn';

describe('passcode hashing and verification', () => {
  it('validates 4 to 6 digit numeric PINs only', () => {
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin('987654')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('1234567')).toBe(false);
    expect(isValidPin('12a4')).toBe(false);
  });

  it('hashes with salted PBKDF2-SHA256 and verifies in constant time', async () => {
    const d1 = await hashPasscode('2580', undefined, 2_000);
    const d2 = await hashPasscode('2580', undefined, 2_000);
    // Random salts make two digests of the same PIN distinct.
    expect(d1.salt).not.toBe(d2.salt);
    expect(d1.hash).not.toBe(d2.hash);

    expect(await verifyPasscode('2580', d1)).toBe(true);
    expect(await verifyPasscode('2581', d1)).toBe(false);
    expect(await verifyPasscode('', d1)).toBe(false);
  });
});

describe('lockout backoff and relock timing', () => {
  beforeEach(() => {
    clearLockState();
  });

  it('applies exponential lockout after 5 wrong tries, capped at 5 minutes', () => {
    expect(lockoutDelayMs(1)).toBe(0);
    expect(lockoutDelayMs(4)).toBe(0);
    expect(lockoutDelayMs(5)).toBe(30_000);
    expect(lockoutDelayMs(6)).toBe(60_000);
    expect(lockoutDelayMs(7)).toBe(120_000);
    expect(lockoutDelayMs(8)).toBe(240_000);
    expect(lockoutDelayMs(12)).toBe(300_000);
  });

  it('locks after 5 wrong attempts and resets upon a valid unlock or clearLockState', async () => {
    await enablePasscode('4321', 5);
    useLockStore.getState().lockNow();
    expect(useLockStore.getState().locked).toBe(true);

    const t0 = 1_700_000_000_000;
    for (let i = 1; i <= 4; i++) {
      const r = await attemptPasscode('0000', t0);
      expect(r).toEqual({ ok: false, lockedUntil: 0, failedAttempts: i });
    }
    const fifth = await attemptPasscode('0000', t0);
    expect(fifth).toEqual({ ok: false, lockedUntil: t0 + 30_000, failedAttempts: 5 });

    // Even the right PIN is rejected while inside the cooldown window.
    const duringCooldown = await attemptPasscode('4321', t0 + 10_000);
    expect(duringCooldown.ok).toBe(false);

    // After the cooldown elapses, the right PIN unlocks and clears failedAttempts.
    const unlocked = await attemptPasscode('4321', t0 + 30_001);
    expect(unlocked).toEqual({ ok: true, lockedUntil: 0, failedAttempts: 0 });
    expect(useLockStore.getState().locked).toBe(false);

    disablePasscode();
    expect(useLockStore.getState().enabled).toBe(false);
  });

  it('relocks only when background time reaches relockMinutes (1, 5, 15 or 0)', async () => {
    expect(shouldRelock(null, 100_000, 1)).toBe(false);
    expect(shouldRelock(100_000, 159_999, 1)).toBe(false);
    expect(shouldRelock(100_000, 160_000, 1)).toBe(true);

    await enablePasscode('1357', 5);
    expect(useLockStore.getState().locked).toBe(false);

    useLockStore.getState().markHidden(1_000_000);
    useLockStore.getState().markVisible(1_000_000 + 4 * 60_000);
    expect(useLockStore.getState().locked).toBe(false);

    useLockStore.getState().markHidden(1_000_000);
    useLockStore.getState().markVisible(1_000_000 + 5 * 60_000);
    expect(useLockStore.getState().locked).toBe(true);

    setRelockMinutes(15);
    expect(useLockStore.getState().relockMinutes).toBe(15);
  });
});

describe('app-switcher cover', () => {
  it('obeys the cover toggle independently of passcode lock', () => {
    expect(shouldShowCover(false, true)).toBe(false);
    expect(shouldShowCover(true, true)).toBe(true);
    expect(shouldShowCover(true, false)).toBe(false);
  });
});

describe('webauthn base64url encoding', () => {
  it('round-trips arbitrary credential ID bytes', () => {
    const raw = new Uint8Array([0, 1, 2, 62, 63, 128, 254, 255, 42, 99, 17]);
    const encoded = toBase64Url(raw);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(Array.from(fromBase64Url(encoded))).toEqual(Array.from(raw));
  });
});
