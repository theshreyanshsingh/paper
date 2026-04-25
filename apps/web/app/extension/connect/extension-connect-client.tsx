'use client';

import { useEffect, useState } from 'react';

import { PAPER_EXTENSION_BRIDGE, type PaperExtensionTokenResponse } from '@paper/shared';
import { ExtensionConnectShell } from './extension-connect-shell';

type Props = { state: string; extId: string };

export function ExtensionConnectClient({ state, extId }: Props) {
  const [message, setMessage] = useState('We are finishing sign-in for the Paper extension.');
  const [status, setStatus] = useState<'loading' | 'error' | 'success'>('loading');

  useEffect(() => {
    void (async () => {
      try {
        const r = await fetch('/api/extension/token', { method: 'POST' });
        if (!r.ok) {
          setStatus('error');
          setMessage('Could not complete sign-in. Return to the Paper extension and try again.');
          return;
        }
        const data = (await r.json()) as PaperExtensionTokenResponse;
        type ChromeLike = { runtime?: { sendMessage?: (extId: string, msg: unknown) => Promise<unknown> } };
        const w = globalThis as typeof globalThis & { chrome?: ChromeLike };
        if (typeof w.chrome === 'undefined' || !w.chrome?.runtime?.sendMessage) {
          setStatus('error');
          setMessage('Open this page in Google Chrome with the Paper extension installed.');
          return;
        }
        await w.chrome.runtime.sendMessage(extId, {
          type: PAPER_EXTENSION_BRIDGE,
          event: 'token' as const,
          state,
          payload: data,
        } as const);
        setStatus('success');
        setMessage('You can close this tab. Return to the meeting tab to use Paper.');
      } catch (e) {
        setStatus('error');
        setMessage(e instanceof Error ? e.message : 'Something went wrong.');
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
