import { create } from 'zustand';

export const LOCK_STORAGE_KEY = 'mf:lock';
export const PBKDF2_ITERATIONS = 100_000;
export const RELOCK_OPTIONS = [0, 1, 5, 15] as const;
export type RelockMinutes = (typeof RELOCK_OPTIONS)[number];

export interface PasscodeDigest {
  hash: string;
  salt: string;
  iterations: number;
}

export interface LockConfig {
  enabled: boolean;
  hash: string | null;
  salt: string | null;
  iterations: number;
  relockMinutes: RelockMinutes;
  webauthnId: string | null;
  coverEnabled: boolean;
  failedAttempts: number;
  lockedUntil: number;
}

const DEFAULT_CONFIG: LockConfig = {
  enabled: false,
  hash: null,
  salt: null,
  iterations: PBKDF2_ITERATIONS,
  relockMinutes: 1,
  webauthnId: null,
  coverEnabled: true,
  failedAttempts: 0,
  lockedUntil: 0,
};

let memoryConfig: LockConfig = { ...DEFAULT_CONFIG };

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) throw new Error('Invalid hex string');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Validate a 4 to 6 digit numeric PIN. */
export function isValidPin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

/** Salted PBKDF2-SHA256 digest of a numeric passcode, stored only on this device. */
export async function hashPasscode(
  pin: string,
  saltHex?: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<PasscodeDigest> {
  const saltBytes = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder().encode(pin);
  const keyMaterial = await crypto.subtle.importKey('raw', enc, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    hash: bytesToHex(new Uint8Array(bits)),
    salt: bytesToHex(saltBytes),
    iterations,
  };
}

/** Verify a PIN against a stored PBKDF2 digest in constant time. */
export async function verifyPasscode(
  pin: string,
  digest: Pick<PasscodeDigest, 'hash' | 'salt'> & { iterations?: number },
): Promise<boolean> {
  if (!digest.hash || !digest.salt) return false;
  try {
    const computed = await hashPasscode(pin, digest.salt, digest.iterations ?? PBKDF2_ITERATIONS);
    return constantTimeEqual(computed.hash, digest.hash);
  } catch {
    return false;
  }
}

/**
 * Exponential backoff after repeated wrong tries:
 * - First 4 wrong tries: 0ms
 * - 5th wrong try: 30s
 * - 6th: 60s, 7th: 120s, 8th: 240s, 9th+: 300s (5 minutes max, never permanent).
 */
export function lockoutDelayMs(failedAttempts: number): number {
  if (failedAttempts < 5) return 0;
  const step = Math.min(failedAttempts - 5, 4);
  return Math.min(300_000, 30_000 * 2 ** step);
}

/** Decide whether the app has been in the background long enough to relock. */
export function shouldRelock(hiddenAtMs: number | null, nowMs: number, relockMinutes: number): boolean {
  if (hiddenAtMs === null) return false;
  const thresholdMs = Math.max(0, relockMinutes) * 60_000;
  return nowMs - hiddenAtMs >= thresholdMs;
}

/** The app-switcher cover follows its own setting, regardless of whether passcode lock is enabled. */
export function shouldShowCover(hidden: boolean, coverEnabled: boolean): boolean {
  return hidden && coverEnabled;
}

function normalizeConfig(parsed: Partial<LockConfig>): LockConfig {
  const relock = RELOCK_OPTIONS.includes(parsed.relockMinutes as RelockMinutes)
    ? (parsed.relockMinutes as RelockMinutes)
    : DEFAULT_CONFIG.relockMinutes;
  return {
    enabled: Boolean(parsed.enabled && parsed.hash && parsed.salt),
    hash: typeof parsed.hash === 'string' ? parsed.hash : null,
    salt: typeof parsed.salt === 'string' ? parsed.salt : null,
    iterations: typeof parsed.iterations === 'number' && parsed.iterations > 0 ? parsed.iterations : PBKDF2_ITERATIONS,
    relockMinutes: relock,
    webauthnId: typeof parsed.webauthnId === 'string' ? parsed.webauthnId : null,
    coverEnabled: parsed.coverEnabled !== false,
    failedAttempts: typeof parsed.failedAttempts === 'number' ? Math.max(0, parsed.failedAttempts) : 0,
    lockedUntil: typeof parsed.lockedUntil === 'number' ? Math.max(0, parsed.lockedUntil) : 0,
  };
}

function readStoredConfig(): LockConfig {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LOCK_STORAGE_KEY);
      if (!raw) return { ...memoryConfig };
      const parsed = JSON.parse(raw) as Partial<LockConfig>;
      memoryConfig = normalizeConfig(parsed);
      return { ...memoryConfig };
    }
  } catch {
    // Fall back to in-memory config
  }
  return { ...memoryConfig };
}

function writeStoredConfig(cfg: LockConfig): void {
  memoryConfig = normalizeConfig(cfg);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify(memoryConfig));
    }
  } catch {
    // Private browsing or quota full
  }
}

export interface LockStoreState extends LockConfig {
  /** Whether the session is currently locked and waiting for biometric or PIN. */
  locked: boolean;
  /** Timestamp when the app went to the background. */
  hiddenAt: number | null;
  lockNow: () => void;
  unlockSession: () => void;
  markHidden: (atMs?: number) => void;
  markVisible: (atMs?: number) => void;
  syncFromStorage: () => void;
}

const initialConfig = readStoredConfig();

export const useLockStore = create<LockStoreState>((set, get) => ({
  ...initialConfig,
  locked: initialConfig.enabled,
  hiddenAt: null,
  lockNow: () => {
    if (get().enabled) set({ locked: true });
  },
  unlockSession: () => {
    const next: LockConfig = {
      enabled: get().enabled,
      hash: get().hash,
      salt: get().salt,
      iterations: get().iterations,
      relockMinutes: get().relockMinutes,
      webauthnId: get().webauthnId,
      coverEnabled: get().coverEnabled,
      failedAttempts: 0,
      lockedUntil: 0,
    };
    writeStoredConfig(next);
    set({ ...next, locked: false, hiddenAt: null });
  },
  markHidden: (atMs = Date.now()) => {
    if (!get().enabled) return;
    set({ hiddenAt: atMs, ...(get().relockMinutes === 0 ? { locked: true } : {}) });
  },
  markVisible: (atMs = Date.now()) => {
    const state = get();
    if (!state.enabled) {
      set({ hiddenAt: null, locked: false });
      return;
    }
    if (shouldRelock(state.hiddenAt, atMs, state.relockMinutes)) {
      set({ locked: true, hiddenAt: null });
    } else {
      set({ hiddenAt: null });
    }
  },
  syncFromStorage: () => {
    const next = readStoredConfig();
    set({ ...next, locked: next.enabled ? get().locked : false });
  },
}));

export function getLockConfig(): LockConfig {
  return readStoredConfig();
}

export async function enablePasscode(pin: string, relockMinutes?: RelockMinutes): Promise<LockConfig> {
  if (!isValidPin(pin)) throw new Error('Passcode must be 4 to 6 digits.');
  const digest = await hashPasscode(pin);
  const current = readStoredConfig();
  const next: LockConfig = {
    ...current,
    enabled: true,
    hash: digest.hash,
    salt: digest.salt,
    iterations: digest.iterations,
    relockMinutes: relockMinutes ?? current.relockMinutes ?? 1,
    failedAttempts: 0,
    lockedUntil: 0,
  };
  writeStoredConfig(next);
  useLockStore.setState({ ...next, locked: false, hiddenAt: null });
  return next;
}

export function disablePasscode(): void {
  const current = readStoredConfig();
  const next: LockConfig = {
    ...DEFAULT_CONFIG,
    coverEnabled: current.coverEnabled,
    relockMinutes: current.relockMinutes,
  };
  writeStoredConfig(next);
  useLockStore.setState({ ...next, locked: false, hiddenAt: null });
}

export function setRelockMinutes(relockMinutes: RelockMinutes): void {
  const current = readStoredConfig();
  const next: LockConfig = { ...current, relockMinutes };
  writeStoredConfig(next);
  useLockStore.setState({ relockMinutes });
}

export function setWebAuthnCredential(webauthnId: string | null): void {
  const current = readStoredConfig();
  const next: LockConfig = { ...current, webauthnId };
  writeStoredConfig(next);
  useLockStore.setState({ webauthnId });
}

export function setCoverEnabled(coverEnabled: boolean): void {
  const current = readStoredConfig();
  const next: LockConfig = { ...current, coverEnabled };
  writeStoredConfig(next);
  useLockStore.setState({ coverEnabled });
}

export function clearLockState(): void {
  memoryConfig = { ...DEFAULT_CONFIG };
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LOCK_STORAGE_KEY);
  } catch {}
  useLockStore.setState({ ...DEFAULT_CONFIG, locked: false, hiddenAt: null });
}

export interface PasscodeAttemptResult {
  ok: boolean;
  lockedUntil: number;
  failedAttempts: number;
}

export async function attemptPasscode(pin: string, nowMs = Date.now()): Promise<PasscodeAttemptResult> {
  const current = readStoredConfig();
  if (!current.enabled || !current.hash || !current.salt) {
    useLockStore.getState().unlockSession();
    return { ok: true, lockedUntil: 0, failedAttempts: 0 };
  }
  if (current.lockedUntil > nowMs) {
    return { ok: false, lockedUntil: current.lockedUntil, failedAttempts: current.failedAttempts };
  }
  const matches = await verifyPasscode(pin, {
    hash: current.hash,
    salt: current.salt,
    iterations: current.iterations,
  });
  if (matches) {
    useLockStore.getState().unlockSession();
    return { ok: true, lockedUntil: 0, failedAttempts: 0 };
  }
  const failedAttempts = current.failedAttempts + 1;
  const delay = lockoutDelayMs(failedAttempts);
  const lockedUntil = delay > 0 ? nowMs + delay : 0;
  const next: LockConfig = {
    ...current,
    failedAttempts,
    lockedUntil,
  };
  writeStoredConfig(next);
  useLockStore.setState({ failedAttempts, lockedUntil });
  return { ok: false, lockedUntil, failedAttempts };
}
