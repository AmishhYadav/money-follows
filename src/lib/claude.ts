// Hand-offs to Claude (the owner's Pro plan) through the Money Follows custom connector.
// Prompt builders for each launcher live with their feature (wave H).

import { API_URL } from '@/config';
import { supabase } from '@/data/supabase';
import { useDB } from '@/data/store';
import { deviceLabel } from './platform';

export const CLAUDE_CONNECTORS_URL = 'https://claude.ai/settings/connectors';
const LOCAL_KEY = 'mf:connector';

export interface ConnectorRow {
  id: string;
  label: string | null;
  created_at: string;
  last_used_at: string | null;
}

export function connectorUrl(key: string) {
  return `${API_URL}/mcp/${key}`;
}

export function savedConnectorUrl(): string | null {
  try {
    return localStorage.getItem(LOCAL_KEY);
  } catch {
    return null;
  }
}

async function sha256Hex(input: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Make a new connector link. Only its hash is stored on the server. */
export async function createConnector(): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const key = 'mfc_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const { error } = await supabase.from('access_tokens').insert({
    user_id: useDB.getState().userId,
    kind: 'connector',
    token_hash: await sha256Hex(key),
    label: `Created on ${deviceLabel()}`,
  });
  if (error) throw error;
  const url = connectorUrl(key);
  try {
    localStorage.setItem(LOCAL_KEY, url);
  } catch {
    /* shown once anyway */
  }
  return url;
}

export async function listConnectors(): Promise<ConnectorRow[]> {
  const { data, error } = await supabase
    .from('access_tokens')
    .select('id, label, created_at, last_used_at')
    .eq('kind', 'connector')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function revokeConnectors(): Promise<void> {
  const { error } = await supabase.from('access_tokens').delete().eq('kind', 'connector');
  if (error) throw error;
  try {
    localStorage.removeItem(LOCAL_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Copy the prompt and open Claude with it pre-filled. Both calls run in the
 * same tick so Safari keeps the tap's user activation for each.
 */
export function openClaude(prompt: string) {
  void navigator.clipboard?.writeText(prompt).catch(() => {});
  window.open(`https://claude.ai/new?q=${encodeURIComponent(prompt)}`, '_blank', 'noopener');
}
