'use client';
import {useCallback, useEffect, useRef, useState} from 'react';
import type {User} from '@supabase/supabase-js';
import {supabase} from './supabase';
import {getError} from './errors';
import {tr} from './i18n';
import {
  enqueue,
  isEventOp,
  isNetworkError,
  opsFor,
  readOutbox,
  removeOp,
  writeOutbox,
  type OutboxOp,
} from './outbox';
import type {BabyEvent, Feeding} from './types';

/**
 * The offline queue for feedings and care events: what is waiting, how to add or remove an op, and
 * replaying the queue.
 * `tick` is the 30-second clock; while something is queued, each tick retries the upload.
 */
export function useOutbox({
  user,
  familyId,
  loaded,
  tick,
  onSynced,
  onSyncedEvent,
  onRejectedEvent,
  onError,
}: {
  user: User | null;
  familyId: string;
  /** True once this family's data has loaded, so replayed rows merge into a complete list. */
  loaded: boolean;
  tick: number;
  onSynced: (row: Feeding) => void;
  onSyncedEvent: (row: BabyEvent) => void;
  /** The server refused a queued care event; the caller drops its local copy. */
  onRejectedEvent: (op: OutboxOp) => void;
  onError: (message: string) => void;
}) {
  // Anything queued in an earlier session is picked up here; during prerender there is no storage, so [].
  const [outbox, setOutbox] = useState<OutboxOp[]>(readOutbox);
  const flushing = useRef(false);
  // Queued changes for this user and family, re-read from storage so every caller sees the latest.
  const pendingOps = useCallback(
    () => (user && familyId ? opsFor(readOutbox(), user.id, familyId) : []),
    [user, familyId],
  );
  const queueOp = useCallback((op: OutboxOp) => {
    const next = enqueue(readOutbox(), op);
    writeOutbox(next);
    setOutbox(next);
  }, []);
  const dequeue = useCallback((id: string) => {
    const next = removeOp(readOutbox(), id);
    writeOutbox(next);
    setOutbox(next);
  }, []);
  // Replays queued changes in order; stops at the first network failure and tries again later.
  const flush = useCallback(async () => {
    if (flushing.current || !user || !familyId) return;
    const ops = pendingOps();
    if (!ops.length) return;
    flushing.current = true;
    try {
      const sb = supabase();
      for (const op of ops) {
        const table = isEventOp(op) ? 'baby_events' : 'feedings';
        const res =
          op.kind === 'insert'
            ? await sb
                .from(table)
                .insert({...op.payload, id: op.id, created_by: op.userId})
                .select()
                .single()
            : await sb
                .from(table)
                .update(op.payload)
                .eq('id', op.id)
                .eq('family_id', op.payload.family_id)
                .select()
                .single();
        if (res.error) {
          if (isNetworkError(res.error)) break;
          dequeue(op.id);
          // A second running sleep: someone else in the family started this one first.
          if (isEventOp(op) && /one_open_sleep/.test(res.error.message)) {
            onRejectedEvent(op);
            onError(
              tr(
                '家人已经在记录这次睡眠，离线时记的那一条已取消。',
                'A family member is already timing this sleep, so the one logged offline was dropped.',
              ),
            );
            continue;
          }
          // 23505: this insert already reached the server on an earlier attempt.
          if (res.error.code !== '23505') {
            if (isEventOp(op)) onRejectedEvent(op);
            onError(
              tr(
                `有一条离线记录无法同步（${getError(res.error)}），已跳过。`,
                `An offline record couldn’t be synced (${getError(res.error)}) and was skipped.`,
              ),
            );
          }
          continue;
        }
        dequeue(op.id);
        if (isEventOp(op)) onSyncedEvent(res.data as BabyEvent);
        else onSynced(res.data as Feeding);
      }
    } finally {
      flushing.current = false;
    }
  }, [user, familyId, pendingOps, dequeue, onSynced, onSyncedEvent, onRejectedEvent, onError]);
  // Replay the queue once the family has loaded, so synced rows merge into a complete list.
  useEffect(() => {
    if (loaded) flush().catch(() => {});
  }, [loaded, flush]);
  const pendingCount = user && familyId ? opsFor(outbox, user.id, familyId).length : 0;
  useEffect(() => {
    if (pendingCount) flush().catch(() => {});
  }, [tick, pendingCount, flush]);
  return {pendingOps, queueOp, dequeue, flush, pendingCount};
}
