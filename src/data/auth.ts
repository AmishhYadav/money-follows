// Session state + the single-owner account flow.

import { create } from 'zustand';
import type { Session } from '@supabase/supabase-js';
import { API_URL } from '@/config';
import { supabase } from './supabase';
import { clearShortcutKey } from '@/features/capture/keys';
import { clearLocal, startSync } from './sync';

interface AuthState {
  status: 'loading' | 'signedOut' | 'signedIn';
  userId: string | null;
  email: string | null;
}

export const useAuth = create<AuthState>(() => ({ status: 'loading', userId: null, email: null }));

let started = false;

function apply(session: Session | null) {
  const prev = useAuth.getState();
  if (!session) {
    if (prev.userId) clearLocal(prev.userId);
    // The Shortcuts key is a credential: the next person on this browser must not inherit it.
    clearShortcutKey();
    useAuth.setState({ status: 'signedOut', userId: null, email: null });
    return;
  }
  const userId = session.user.id;
  useAuth.setState({ status: 'signedIn', userId, email: session.user.email ?? null });
  if (prev.userId !== userId) startSync(userId);
}

export function initAuth() {
  if (started) return;
  started = true;
  supabase.auth.getSession().then(({ data }) => apply(data.session));
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'INITIAL_SESSION') return;
    if (event === 'TOKEN_REFRESHED' && session) {
      supabase.realtime.setAuth(session.access_token);
      return;
    }
    apply(session);
  });
}

export async function ownerExists(): Promise<boolean | null> {
  try {
    const res = await fetch(`${API_URL}/account`, { cache: 'no-store' });
    if (!res.ok) return null;
    return Boolean((await res.json()).ownerExists);
  } catch {
    return null;
  }
}

function friendly(message: string): string {
  if (/invalid login credentials/i.test(message)) return "That email and password don't match.";
  if (/email not confirmed/i.test(message)) return 'This email has not been confirmed yet.';
  if (/fetch|network/i.test(message)) return "Can't reach Money Follows. Check your connection.";
  return message;
}

export async function signIn(email: string, password: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  return error ? friendly(error.message) : null;
}

export async function createOwner(email: string, password: string, name: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return body.error ?? "Couldn't create the account.";
  } catch {
    return "Can't reach Money Follows. Check your connection.";
  }
  return signIn(email, password);
}

export async function signOut() {
  await supabase.auth.signOut();
}
