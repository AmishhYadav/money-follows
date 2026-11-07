// Receipt photos: compressed on the device to 300 KB or less, uploaded to the private `receipts`
// bucket under <user_id>/<attachment_id>.jpg, with an `attachments` row pointing at it.
// Offline: the photo waits in IndexedDB and uploads when the connection returns, so a receipt
// snapped in a basement shop is not lost. The attachment row is written once the upload succeeds.

import { create } from 'zustand';
import { del, get, set } from 'idb-keyval';
import type { Attachment } from '@core/types.ts';
import { put, remove, rowBase, useDB } from '@/data/store';
import { supabase } from '@/data/supabase';

export const MAX_RECEIPT_BYTES = 300 * 1024;
const MAX_SIDE = 1600;

export interface Attempt {
  width: number;
  height: number;
  quality: number;
}

/** The sizes and JPEG qualities to try, best first, until one fits the limit. Pure. */
export function receiptAttempts(srcW: number, srcH: number): Attempt[] {
  const out: Attempt[] = [];
  let scale = Math.min(1, MAX_SIDE / Math.max(srcW, srcH));
  for (let step = 0; step < 5; step++) {
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    for (const quality of [0.82, 0.7, 0.58, 0.46]) out.push({ width, height, quality });
    scale *= 0.8;
  }
  return out;
}

export interface Compressed {
  blob: Blob;
  width: number;
  height: number;
}

/** Shrink a photo to a JPEG of at most 300 KB (or the smallest we can make). */
export async function compressImage(file: Blob): Promise<Compressed> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d');
    if (!g) throw new Error('No canvas');
    let last: Compressed | null = null;
    for (const a of receiptAttempts(bitmap.width, bitmap.height)) {
      canvas.width = a.width;
      canvas.height = a.height;
      g.fillStyle = '#fff'; // flatten transparency (screenshots) onto white
      g.fillRect(0, 0, a.width, a.height);
      g.drawImage(bitmap, 0, 0, a.width, a.height);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', a.quality));
      if (!blob) continue;
      last = { blob, width: a.width, height: a.height };
      if (blob.size <= MAX_RECEIPT_BYTES) break;
    }
    if (!last) throw new Error('Could not compress the photo');
    return last;
  } finally {
    bitmap.close();
  }
}

// ─── upload and the offline queue ───────────────────────────────────────────

interface Queued {
  attId: string;
  txnId: string;
  userId: string;
  blob: Blob;
  width: number;
  height: number;
}

const QUEUE_KEY = 'mf:receipt-queue';

/** Receipts waiting to upload, by transaction (for "1 receipt waiting" on its detail). */
export const usePendingReceipts = create<{ byTxn: Record<string, number> }>(() => ({ byTxn: {} }));

async function readQueue(): Promise<string[]> {
  return ((await get<string[]>(QUEUE_KEY)) ?? []).filter(Boolean);
}

async function refreshPending() {
  const byTxn: Record<string, number> = {};
  for (const id of await readQueue()) {
    const q = await get<Queued>(`${QUEUE_KEY}:${id}`);
    if (q) byTxn[q.txnId] = (byTxn[q.txnId] ?? 0) + 1;
  }
  usePendingReceipts.setState({ byTxn });
}

async function upload(q: Queued): Promise<boolean> {
  const path = `${q.userId}/${q.attId}.jpg`;
  const { error } = await supabase.storage.from('receipts').upload(path, q.blob, { contentType: 'image/jpeg', upsert: true });
  if (error) return false;
  const row: Attachment = {
    ...rowBase(),
    id: q.attId,
    transaction_id: q.txnId,
    path,
    mime: 'image/jpeg',
    size: q.blob.size,
    width: q.width,
    height: q.height,
  };
  put('attachments', row);
  return true;
}

let flushing = false;

/** Upload everything that is waiting. Safe to call any time; one run at a time. */
export async function flushReceiptQueue(): Promise<void> {
  if (flushing || !useDB.getState().userId) return;
  flushing = true;
  try {
    for (const id of await readQueue()) {
      const q = await get<Queued>(`${QUEUE_KEY}:${id}`);
      const keep = async () => {
        await set(QUEUE_KEY, (await readQueue()).filter((x) => x !== id));
        await del(`${QUEUE_KEY}:${id}`);
      };
      if (!q) {
        await keep();
        continue;
      }
      const txn = useDB.getState().rows.transactions[q.txnId];
      if (!txn || txn.deleted_at || q.userId !== useDB.getState().userId) {
        await keep(); // the transaction is gone: nothing to attach to
        continue;
      }
      if (await upload(q)) await keep();
      else break; // still offline: try again later, in order
    }
  } finally {
    flushing = false;
    await refreshPending();
  }
}

/** Compress a photo and attach it to a transaction. Resolves 'uploaded' or 'queued' (offline). */
export async function attachReceipt(txnId: string, file: Blob): Promise<'uploaded' | 'queued'> {
  const userId = useDB.getState().userId;
  if (!userId) throw new Error('Not signed in');
  const { blob, width, height } = await compressImage(file);
  const q: Queued = { attId: crypto.randomUUID(), txnId, userId, blob, width, height };
  // Online: straight up. Offline (or the server says no): keep the photo on the device and retry later.
  if (await upload(q).catch(() => false)) return 'uploaded';
  await set(`${QUEUE_KEY}:${q.attId}`, q);
  await set(QUEUE_KEY, [...(await readQueue()), q.attId]);
  await refreshPending();
  return 'queued';
}

/** A short-lived link to view a receipt (the bucket is private). */
export async function receiptUrl(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from('receipts').createSignedUrl(path, 3600);
  return error ? null : data.signedUrl;
}

/** Remove a receipt: the row goes to Recently deleted with its transaction rules; the file stays until purged. */
export function removeReceipt(attachmentId: string): string | null {
  return remove('attachments', attachmentId);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushReceiptQueue());
  // After the first sync, pick up anything a previous session left behind.
  window.setTimeout(() => void flushReceiptQueue().catch(() => {}), 8000);
}
