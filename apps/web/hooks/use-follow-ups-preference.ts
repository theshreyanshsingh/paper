'use client';

import { readFollowUpsEnabled, STORAGE_FOLLOWUPS } from '@/lib/dashboard-chat-preferences';
import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === STORAGE_FOLLOWUPS) cb();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('paper:followups-pref', cb);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('paper:followups-pref', cb);
  };
}

function getSnapshot(): boolean {
  return readFollowUpsEnabled();
}

/** Server renders default (follow-ups on); hydrated value comes from localStorage. */
function getServerSnapshot(): boolean {
  return true;
}

export function useFollowUpsPreference(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
