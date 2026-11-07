// Face ID / Touch ID / Windows Hello via WebAuthn platform authenticator.
// The credential ID stays in localStorage on this device; verification only proves local
// biometric presence to unlock the device gate, with the PBKDF2 passcode as fallback.

export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < view.length; i++) {
    bin += String.fromCharCode(view[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(str: string): Uint8Array {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/** Check whether this browser and device offer a platform biometric authenticator (Face ID / Touch ID). */
export async function isBiometricAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof window.PublicKeyCredential === 'undefined') {
    return false;
  }
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return true;
  } catch {
    return false;
  }
}

/** Enroll Face ID / Touch ID on this device and return the base64url credential ID. */
export async function registerBiometric(ownerName = 'Money Follows Owner'): Promise<string> {
  if (typeof navigator === 'undefined' || !navigator.credentials?.create) {
    throw new Error('Face ID / Touch ID is not supported in this browser.');
  }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const rpId = typeof location !== 'undefined' && location.hostname ? location.hostname : 'localhost';

  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'Money Follows', id: rpId },
      user: {
        id: userId,
        name: ownerName,
        displayName: ownerName,
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256
        { type: 'public-key', alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60_000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;

  if (!cred || !cred.rawId) {
    throw new Error('Biometric setup was cancelled.');
  }
  return toBase64Url(cred.rawId);
}

/** Prompt Face ID / Touch ID for a stored credential ID. Returns true when verified. */
export async function verifyBiometric(credentialId: string): Promise<boolean> {
  if (!credentialId || typeof navigator === 'undefined' || !navigator.credentials?.get) {
    return false;
  }
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const rawId = fromBase64Url(credentialId);
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [
          {
            type: 'public-key',
            id: rawId as BufferSource,
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 45_000,
      },
    })) as PublicKeyCredential | null;
    return Boolean(assertion && assertion.rawId);
  } catch {
    return false;
  }
}
