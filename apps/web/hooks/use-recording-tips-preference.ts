'use client';

import {
  readRecordingTipsEnabled,
  STORAGE_RECORDING_TIPS,
} from '@/lib/dashboard-chat-preferences';
import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === STORAGE_RECORDING_TIPS) cb();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('paper:recording-tips-pref', cb);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('paper:recording-tips-pref', cb);
  };
}

function getSnapshot(): boolean {
  return readRecordingTipsEnabled();
}

function getServerSnapshot(): boolean {
  return true;
}

export function useRecordingTipsPreference(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
