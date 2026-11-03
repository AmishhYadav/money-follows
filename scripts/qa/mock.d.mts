// Types for mock.mjs (the in-memory Supabase used by visual QA).
import type { Fixture } from './fixture.mjs';

export interface MockRequest {
  method: string;
  url: string | URL;
  headers?: Record<string, string>;
  body?: string;
  bodyBuffer?: Buffer | null;
}
export interface MockReply {
  status: number;
  headers: Record<string, string>;
  body: string | Buffer;
  abort?: boolean;
}
export interface MockBackend {
  db: Record<string, Array<Record<string, any>>>;
  log: string[];
  blobs: Map<string, { body: Buffer; type: string }>;
  state: { restDown: boolean; owner: string; signIn: string; latency: number };
  routes: Record<string, (req: { method: string; sub: string; body: string }) => MockReply>;
  request(req: MockRequest): Promise<MockReply>;
  attachSocket(ws: unknown): void;
  emit(table: string, type: 'INSERT' | 'UPDATE' | 'DELETE', record: Record<string, any>, old?: Record<string, any>): void;
  remoteEdit(table: string, id: string, patch: Record<string, any>): Record<string, any>;
  remoteInsert(table: string, row: Record<string, any>): Record<string, any>;
  serverNow(): string;
  fixture: Fixture;
}
export function createBackend(fixture: Fixture, opts?: { nowMs?: number; owner?: string; signIn?: string; latency?: number; restDown?: boolean }): MockBackend;
export function session(nowMs: number, user?: { display_name?: string }): Record<string, any>;
export function fingerprint(fixture: Fixture): string;
