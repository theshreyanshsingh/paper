'use client';

import { useEffect, useRef, useState } from 'react';

import { PAPER_EXTENSION_BRIDGE, type PaperExtensionTokenResponse } from '@paper/shared';
import { ExtensionConnectShell } from './extension-connect-shell';

type Props = { state: string; extId: string };
type ExtensionBridgeAck = { ok: true } | { ok: false; error?: string };

function isBridgeAck(value: unknown): value is ExtensionBridgeAck {
  if (typeof value !== 'object' || value == null) {
    return false;
  }
  const ack = value as { ok?: unknown };
  return ack.ok === true || ack.ok === false;
}

const STATE_MISMATCH_MESSAGE =
  'Already connected or this link expired — reopen sign-in from the extension.';
const EXTENSION_MISSING_MESSAGE = 'Paper extension not installed or disabled.';

function bridgeAckErrorMessage(error: string | undefined): string {
  if (error === 'state_mismatch') return STATE_MISMATCH_MESSAGE;
  return 'Could not save the extension session. Return to Paper in Chrome and try sign-in again.';
}

function thrownErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : '';
  if (/Receiving end does not exist/i.test(msg)) return EXTENSION_MISSING_MESSAGE;
  return msg || 'Something went wrong.';
}

export function ExtensionConnectClient({ state, extId }: Props) {
  const [message, setMessage] = useState('We are finishing sign-in for the Paper extension.');
  const [status, setStatus] = useState<'loading' | 'error' | 'success'>('loading');
  /**
   * The token handoff is one-shot (the extension consumes `state`). StrictMode runs effects twice;
   * a second send would get `state_mismatch` and show a false error, so only send once per key.
   */
  const startedKeyRef = useRef<string | null>(null);
  /** Cancelled flag that survives StrictMode's mount → unmount → mount (refs are preserved). */
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const key = `${state}\n${extId}`;
    if (startedKeyRef.current === key) return;
    startedKeyRef.current = key;

    const finish = (next: 'error' | 'success', text: string) => {
      if (!mountedRef.current) return;
      setStatus(next);
      setMessage(text);
    };

    void (async () => {
      try {
        const r = await fetch('/api/extension/token', { method: 'POST' });
        if (!r.ok) {
          finish('error', 'Could not complete sign-in. Return to the Paper extension and try again.');
          return;
        }
        const data = (await r.json()) as PaperExtensionTokenResponse;
        type ChromeLike = { runtime?: { sendMessage?: (extId: string, msg: unknown) => Promise<unknown> } };
        const w = globalThis as typeof globalThis & { chrome?: ChromeLike };
        if (typeof w.chrome === 'undefined' || !w.chrome?.runtime?.sendMessage) {
          finish('error', 'Open this page in Google Chrome with the Paper extension installed.');
          return;
        }
        const ack: unknown = await w.chrome.runtime.sendMessage(extId, {
          type: PAPER_EXTENSION_BRIDGE,
          event: 'token' as const,
          state,
          payload: data,
        } as const);
        if (!isBridgeAck(ack)) {
          finish('error', bridgeAckErrorMessage(undefined));
          return;
        }
        if (!ack.ok) {
          finish('error', bridgeAckErrorMessage(ack.error));
          return;
        }
        finish('success', 'You can close this tab. Return to the meeting tab to use Paper.');
      } catch (e) {
        finish('error', thrownErrorMessage(e));
      }
    })();
  }, [state, extId]);

  return (
    <ExtensionConnectShell
      title="Welcome back!"
      message={message}
      loading={status === 'loading'}
    />
  );
}
