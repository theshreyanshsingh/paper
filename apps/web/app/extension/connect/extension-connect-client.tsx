'use client';

import { useEffect, useState } from 'react';

import { PAPER_EXTENSION_BRIDGE, type PaperExtensionTokenResponse } from '@paper/shared';

type Props = { state: string; extId: string };

export function ExtensionConnectClient({ state, extId }: Props) {
  const [message, setMessage] = useState('Finishing sign-in…');

  useEffect(() => {
    void (async () => {
      try {
        const r = await fetch('/api/extension/token', { method: 'POST' });
        if (!r.ok) {
          setMessage('Could not complete sign-in. Return to the Paper extension and try again.');
          return;
        }
        const data = (await r.json()) as PaperExtensionTokenResponse;
        type ChromeLike = { runtime?: { sendMessage?: (extId: string, msg: unknown) => Promise<unknown> } };
        const w = globalThis as typeof globalThis & { chrome?: ChromeLike };
        if (typeof w.chrome === 'undefined' || !w.chrome?.runtime?.sendMessage) {
          setMessage('Open this page in Google Chrome with the Paper extension installed.');
          return;
        }
        await w.chrome.runtime.sendMessage(extId, {
          type: PAPER_EXTENSION_BRIDGE,
          event: 'token' as const,
          state,
          payload: data,
        } as const);
        setMessage('You can close this tab. Return to the meeting tab to use Paper.');
      } catch (e) {
        setMessage(e instanceof Error ? e.message : 'Something went wrong.');
      }
    })();
  }, [state, extId]);

  return (
    <div className="mx-auto min-h-dvh max-w-md px-6 py-16 text-center">
      <p className="font-serif text-xl font-semibold text-zinc-900">Paper</p>
      <p className="mt-6 font-sans text-sm leading-relaxed text-zinc-600">{message}</p>
    </div>
  );
}
