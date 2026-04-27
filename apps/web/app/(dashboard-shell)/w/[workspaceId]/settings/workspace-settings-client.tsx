'use client';

import type { KnowledgeDocumentRow } from '@/lib/workspace-api';
import {
  DEFAULT_STT_MODEL_ID,
  STT_MODEL_OPTIONS,
} from '@/lib/stt-model-options';
import { memo, useCallback, useMemo, useState } from 'react';

const sectionTitleClass = 'text-base font-semibold leading-tight tracking-tight text-neutral-900 sm:text-lg';

export type SettingsSectionId =
  | 'recording-privacy'
  | 'ai'
  | 'live-meeting'
  | 'integrations'
  | 'rules'
  | 'knowledge-base';

type NavDef = { id: SettingsSectionId; label: string };

const NAV: NavDef[] = [
  { id: 'recording-privacy', label: 'Recording & privacy' },
  { id: 'ai', label: 'AI settings' },
  { id: 'live-meeting', label: 'Live meeting' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'rules', label: 'Rules' },
  { id: 'knowledge-base', label: 'Knowledge base' },
];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const SettingsSectionTabs = memo(function SettingsSectionTabs(props: {
  active: SettingsSectionId;
  onSelect: (id: SettingsSectionId) => void;
}) {
  const { active, onSelect } = props;
  return (
    <nav
      className="mb-6 flex flex-wrap items-center justify-start gap-1 sm:gap-1.5"
      aria-label="Settings sections"
    >
      {NAV.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect(item.id)}
          className={`rounded-md px-2 py-1 text-xs font-medium transition ${
            active === item.id ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
});

const PlaceholderCard = memo(function PlaceholderCard(props: {
  title: string;
  body: string;
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-neutral-900">{props.title}</p>
      <p className="text-xs leading-relaxed text-neutral-600">{props.body}</p>
    </div>
  );
});

const AiSettingsPanel = memo(function AiSettingsPanel(props: {
  initialModelId: string | null;
}) {
  const [modelId, setModelId] = useState(props.initialModelId ?? DEFAULT_STT_MODEL_ID);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const save = useCallback(async () => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch('/api/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ popupAiModelId: modelId }),
      });
      if (!res.ok) throw new Error('Save failed');
      setMsg('Saved.');
    } catch {
      setMsg('Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }, [modelId]);

  return (
    <div>
      <h1 className={sectionTitleClass}>AI settings</h1>
      <p className="mt-1 text-xs text-neutral-500">Default model used in the extension popup for transcription.</p>
      <div className="mt-4 space-y-2">
        <label className="block text-xs font-medium text-neutral-700" htmlFor="popup-model">
          Popup transcription model
        </label>
        <select
          id="popup-model"
          value={modelId}
          onChange={(e) => setModelId(e.target.value)}
          className="w-full max-w-md rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-300 focus:ring-1 focus:ring-neutral-200"
        >
          {STT_MODEL_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="rounded-md bg-neutral-900 px-2 py-1 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        {msg ? <p className="text-xs text-neutral-600">{msg}</p> : null}
      </div>
    </div>
  );
});

const KnowledgePanel = memo(function KnowledgePanel(props: {
  workspaceId: string;
  initialDocs: KnowledgeDocumentRow[];
}) {
  const { workspaceId, initialDocs } = props;
  const [docs, setDocs] = useState(initialDocs);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge`, {
      credentials: 'same-origin',
    });
    if (!res.ok) return;
    const data = (await res.json()) as { documents: KnowledgeDocumentRow[] };
    setDocs(data.documents);
  }, [workspaceId]);

  const onFile = useCallback(
    async (f: FileList | null) => {
      const file = f?.[0];
      if (!file) return;
      setErr(null);
      setUploading(true);
      try {
        const form = new FormData();
        form.set('file', file);
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge`, {
          method: 'POST',
          body: form,
          credentials: 'same-origin',
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          setErr(j.error ?? 'Upload failed');
          return;
        }
        await refresh();
      } finally {
        setUploading(false);
      }
    },
    [workspaceId, refresh]
  );

  return (
    <div>
      <h1 className={sectionTitleClass}>Knowledge base</h1>
      <p className="mt-1 text-xs text-neutral-500">
        Upload PDF, Word, Excel, or text files for your workspace (max 12MB each). Files are stored securely for future
        retrieval.
      </p>
      <div className="mt-4 space-y-3">
        <label className="inline-flex cursor-pointer items-center rounded-md px-2 py-1 text-xs font-medium text-neutral-800 transition hover:bg-neutral-100">
          <input
            type="file"
            accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain"
            className="sr-only"
            disabled={uploading}
            onChange={(e) => void onFile(e.target.files)}
          />
          {uploading ? 'Uploading…' : 'Add files'}
        </label>
        {err ? <p className="text-xs text-red-600">{err}</p> : null}
        <ul className="space-y-2">
          {docs.length === 0 ? (
            <li className="py-2 text-center text-xs text-neutral-500">No documents yet.</li>
          ) : (
            docs.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate font-medium text-neutral-800">{d.filename}</span>
                <span className="shrink-0 tabular-nums text-neutral-500">{formatBytes(d.sizeBytes)}</span>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
});

const SettingsMain = memo(function SettingsMain(props: {
  section: SettingsSectionId;
  workspaceId: string;
  initialPopupModelId: string | null;
  initialKnowledgeDocs: KnowledgeDocumentRow[];
}) {
  const { section, workspaceId, initialPopupModelId, initialKnowledgeDocs } = props;

  switch (section) {
    case 'recording-privacy':
      return (
        <div>
          <h1 className={sectionTitleClass}>Recording & privacy</h1>
          <div className="mt-4 space-y-4">
            <PlaceholderCard
              title="Capture notice"
              body="Show a clear notice when recording starts. More controls will land here as Paper adds workspace policies."
            />
            <PlaceholderCard
              title="Retention"
              body="Define how long raw media and transcripts are kept. Coming soon."
            />
          </div>
        </div>
      );
    case 'ai':
      return <AiSettingsPanel initialModelId={initialPopupModelId} />;
    case 'live-meeting':
      return (
        <div>
          <h1 className={sectionTitleClass}>Live meeting</h1>
          <div className="mt-4">
            <PlaceholderCard
              title="In-meeting experience"
              body="Real-time captions, highlights, and sharing options will be configured here."
            />
          </div>
        </div>
      );
    case 'integrations':
      return (
        <div>
          <h1 className={sectionTitleClass}>Integrations</h1>
          <div className="mt-4">
            <PlaceholderCard
              title="Connect tools"
              body="Link calendars, CRMs, and chat apps. Integrations are not wired up in this build yet."
            />
          </div>
        </div>
      );
    case 'rules':
      return (
        <div>
          <h1 className={sectionTitleClass}>Rules</h1>
          <div className="mt-4">
            <PlaceholderCard
              title="Automation rules"
              body="Route summaries, tag meetings, and trigger workflows. Coming soon."
            />
          </div>
        </div>
      );
    case 'knowledge-base':
      return <KnowledgePanel workspaceId={workspaceId} initialDocs={initialKnowledgeDocs} />;
    default:
      return null;
  }
});

export function WorkspaceSettingsClient(props: {
  workspaceId: string;
  initialPopupModelId: string | null;
  initialKnowledgeDocs: KnowledgeDocumentRow[];
}) {
  const { workspaceId, initialPopupModelId, initialKnowledgeDocs } = props;
  const [section, setSection] = useState<SettingsSectionId>('recording-privacy');

  const mainProps = useMemo(
    () => ({
      section,
      workspaceId,
      initialPopupModelId,
      initialKnowledgeDocs,
    }),
    [section, workspaceId, initialPopupModelId, initialKnowledgeDocs]
  );

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col bg-white px-4 pb-8 pt-5 sm:px-6 sm:pt-6 lg:px-8">
      <SettingsSectionTabs active={section} onSelect={setSection} />
      <div className="paper-scrollbar-hidden min-h-0 flex-1 overflow-y-auto">
        <SettingsMain {...mainProps} />
      </div>
    </div>
  );
}
