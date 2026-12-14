'use client';

import type { KnowledgeDocumentRow } from '@/lib/workspace-api';
import {
  type DashboardChatModelId,
  DASHBOARD_CHAT_MODEL_OPTIONS,
  resolveStoredDashboardChatModelId,
} from '@paper/shared';
import {
  coercePopupSttModelId,
  STT_MODEL_OPTIONS,
} from '@/lib/stt-model-options';
import { PrefSwitch } from '@/components/dashboard/pref-switch';
import {
  readFollowUpsEnabled,
  writeFollowUpsEnabled,
  readRecordingTipsEnabled,
  writeRecordingTipsEnabled,
} from '@/lib/dashboard-chat-preferences';
import { memo, type ReactNode, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { WorkspaceOpenRouterKey } from './workspace-openrouter-key';
import { NotificationsPanel } from './notifications-panel';
import { GoogleCalendarCard } from './google-calendar-card';

const sectionTitleClass = 'text-base font-semibold leading-tight tracking-tight text-neutral-900 sm:text-lg';

export type SettingsSectionId =
  | 'recording-privacy'
  | 'ai'
  | 'notifications'
  | 'live-meeting'
  | 'integrations'
  | 'rules'
  | 'knowledge-base'
  | 'billing';

type NavDef = { id: SettingsSectionId; label: string };

const NAV: NavDef[] = [
  { id: 'recording-privacy', label: 'Recording & privacy' },
  { id: 'ai', label: 'AI settings' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'integrations', label: 'Integrations' },
];

/** Shown only when the server passes a billing panel (Paper Cloud billing enabled). */
const BILLING_NAV: NavDef = { id: 'billing', label: 'Billing' };

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const SettingsSectionTabs = memo(function SettingsSectionTabs(props: {
  items: NavDef[];
  active: SettingsSectionId;
  onSelect: (id: SettingsSectionId) => void;
}) {
  const { items, active, onSelect } = props;
  return (
    <nav
      className="mb-6 flex flex-wrap items-center justify-start gap-1 sm:gap-1.5"
      aria-label="Settings sections"
    >
      {items.map((item) => (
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

const RecordingPrivacyPanel = memo(function RecordingPrivacyPanel(props: {
  initialParticipantEmailsEnabled: boolean;
}) {
  const participantTitleId = useId();
  const recordingTipsTitleId = useId();
  const [participantEmailsEnabled, setParticipantEmailsEnabled] = useState(
    props.initialParticipantEmailsEnabled
  );
  const [recordingTipsEnabled, setRecordingTipsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    setParticipantEmailsEnabled(props.initialParticipantEmailsEnabled);
  }, [props.initialParticipantEmailsEnabled]);

  useEffect(() => {
    setRecordingTipsEnabled(readRecordingTipsEnabled());
  }, []);

  const persist = useCallback(async (next: boolean) => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch('/api/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ participantEmailsEnabled: next }),
      });
      if (!res.ok) throw new Error('Save failed');
      setParticipantEmailsEnabled(next);
      setMsg('Saved.');
    } catch {
      setMsg('Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }, []);

  const onRecordingTipsChange = useCallback((next: boolean) => {
    writeRecordingTipsEnabled(next);
    setRecordingTipsEnabled(next);
  }, []);

  return (
    <div>
      <h1 className={sectionTitleClass}>Recording & privacy</h1>
      <p className="mt-1 text-xs text-neutral-500">
        Controls for capture and how Paper reaches people you collaborate with.
      </p>
      <div className="mt-6 max-w-md space-y-8">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 pr-2">
            <p id={participantTitleId} className="text-xs font-medium text-neutral-800">
              Participant summary emails
            </p>
            <p className="mt-1 text-[11px] leading-snug text-neutral-500">
              Show a Participants field in the extension while capturing and allow one summary email when the AI output is
              ready (invitees may also see the meeting under Shared with me in the same workspace).
            </p>
          </div>
          <div className="shrink-0 pt-0.5">
            <PrefSwitch
              labelledBy={participantTitleId}
              checked={participantEmailsEnabled}
              disabled={saving}
              onCheckedChange={(next) => void persist(next)}
            />
          </div>
        </div>

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 pr-2">
            <p id={recordingTipsTitleId} className="text-xs font-medium text-neutral-800">
              Recording tips
            </p>
            <p className="mt-1 text-[11px] leading-snug text-neutral-500">
              Extra hints on the Meetings page when your list is empty (this browser only).
            </p>
          </div>
          <div className="shrink-0 pt-0.5">
            <PrefSwitch
              labelledBy={recordingTipsTitleId}
              checked={recordingTipsEnabled}
              onCheckedChange={onRecordingTipsChange}
            />
          </div>
        </div>

        {msg ? <p className="text-xs text-neutral-600">{msg}</p> : null}
      </div>
    </div>
  );
});

const AiSettingsPanel = memo(function AiSettingsPanel(props: {
  workspaceId: string;
  initialPopupModelId: string | null;
  initialDashboardModelId: string | null;
}) {
  const followUpsTitleId = useId();

  const [popupModelId, setPopupModelId] = useState(() =>
    coercePopupSttModelId(props.initialPopupModelId)
  );
  const [dashboardModelId, setDashboardModelId] = useState<DashboardChatModelId>(() =>
    resolveStoredDashboardChatModelId(props.initialDashboardModelId)
  );
  const [askFollowUps, setAskFollowUps] = useState(true);
  const [modelsSaving, setModelsSaving] = useState(false);
  const [modelsMsg, setModelsMsg] = useState<string | null>(null);

  useEffect(() => {
    setAskFollowUps(readFollowUpsEnabled());
  }, []);

  useEffect(() => {
    setPopupModelId(coercePopupSttModelId(props.initialPopupModelId));
  }, [props.initialPopupModelId]);

  useEffect(() => {
    setDashboardModelId(resolveStoredDashboardChatModelId(props.initialDashboardModelId));
  }, [props.initialDashboardModelId]);

  /** Saves both models; `revert` restores the select that changed if the save fails. */
  const persistModels = useCallback(async (popup: string, dashboard: string, revert: () => void) => {
    setModelsSaving(true);
    setModelsMsg(null);
    try {
      const res = await fetch('/api/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          popupAiModelId: popup,
          dashboardChatModelId: dashboard,
        }),
      });
      if (!res.ok) throw new Error('Save failed');
      setModelsMsg('Saved.');
    } catch {
      revert();
      setModelsMsg('Could not save. Try again.');
    } finally {
      setModelsSaving(false);
    }
  }, []);

  useEffect(() => {
    if (modelsMsg !== 'Saved.') return;
    const t = window.setTimeout(() => setModelsMsg(null), 2000);
    return () => window.clearTimeout(t);
  }, [modelsMsg]);

  return (
    <div>
      <h1 className={sectionTitleClass}>AI settings</h1>
      <p className="mt-1 text-xs text-neutral-500">
        Choose models for transcription in the extension and for the Paper dashboard chat agent (OpenRouter model ids).
      </p>

      <div className="mt-6 space-y-6">
        <WorkspaceOpenRouterKey workspaceId={props.workspaceId} />

        <div className="space-y-2">
          <label className="block text-xs font-medium text-neutral-700" htmlFor="popup-model">
            Popup transcription model
          </label>
          <div className="relative max-w-md">
            <select
              id="popup-model"
              value={popupModelId}
              disabled={modelsSaving}
              onChange={(e) => {
                const v = e.target.value;
                const prev = popupModelId;
                setPopupModelId(v);
                void persistModels(v, dashboardModelId, () => setPopupModelId(prev));
              }}
              className="w-full min-w-0 max-w-md cursor-pointer rounded-md border-0 bg-neutral-100 py-1.5 pl-2 pr-9 text-xs text-neutral-900 shadow-none outline-none ring-0 ring-offset-0 appearance-none transition focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 disabled:cursor-not-allowed disabled:opacity-60 sm:min-w-[12rem]"
            >
              {STT_MODEL_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <svg
              className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </div>
          <p className="text-[11px] text-neutral-500">Used by the browser extension for meeting audio transcription.</p>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-medium text-neutral-700" htmlFor="dashboard-chat-model">
            Dashboard chat model
          </label>
          <div className="relative max-w-md">
            <select
              id="dashboard-chat-model"
              value={dashboardModelId}
              disabled={modelsSaving}
              onChange={(e) => {
                const v = e.target.value as DashboardChatModelId;
                const prev = dashboardModelId;
                setDashboardModelId(v);
                void persistModels(popupModelId, v, () => setDashboardModelId(prev));
              }}
              className="w-full min-w-0 max-w-md cursor-pointer rounded-md border-0 bg-neutral-100 py-1.5 pl-2 pr-9 text-xs text-neutral-900 shadow-none outline-none ring-0 ring-offset-0 appearance-none transition focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 disabled:cursor-not-allowed disabled:opacity-60 sm:min-w-[12rem]"
            >
              {DASHBOARD_CHAT_MODEL_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <svg
              className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </div>
          <p className="text-[11px] text-neutral-500">Used for Ask Paper on the web dashboard.</p>
        </div>

        <div className="flex max-w-md items-start justify-between gap-4">
          <div className="min-w-0 flex-1 pr-2">
            <p id={followUpsTitleId} className="text-xs font-medium text-neutral-800">
              Suggested follow-ups
            </p>
            <p className="mt-1 text-[11px] leading-snug text-neutral-500">
              Show follow-up ideas under replies on Ask Paper (this device only until server preferences exist).
            </p>
          </div>
          <div className="shrink-0 pt-0.5">
            <PrefSwitch
              labelledBy={followUpsTitleId}
              checked={askFollowUps}
              onCheckedChange={(next) => {
                writeFollowUpsEnabled(next);
                setAskFollowUps(next);
              }}
            />
          </div>
        </div>

        {modelsSaving ? (
          <p className="text-[11px] text-neutral-500">Saving…</p>
        ) : modelsMsg ? (
          <p className="text-[11px] text-neutral-500">{modelsMsg}</p>
        ) : null}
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
  initialDashboardModelId: string | null;
  initialKnowledgeDocs: KnowledgeDocumentRow[];
  initialParticipantEmailsEnabled: boolean;
  initialWeeklyDigestEnabled: boolean;
  initialTimezone: string | null;
  billingPanel?: ReactNode;
  googleCalendarNotice?: string;
}) {
  const {
    section,
    workspaceId,
    initialPopupModelId,
    initialDashboardModelId,
    initialKnowledgeDocs,
    initialParticipantEmailsEnabled,
    initialWeeklyDigestEnabled,
    initialTimezone,
    billingPanel,
    googleCalendarNotice,
  } = props;

  switch (section) {
    case 'recording-privacy':
      return <RecordingPrivacyPanel initialParticipantEmailsEnabled={initialParticipantEmailsEnabled} />;
    case 'ai':
      return (
        <AiSettingsPanel
          workspaceId={workspaceId}
          initialPopupModelId={initialPopupModelId}
          initialDashboardModelId={initialDashboardModelId}
        />
      );
    case 'notifications':
      return (
        <NotificationsPanel
          titleClassName={sectionTitleClass}
          initialWeeklyDigestEnabled={initialWeeklyDigestEnabled}
          initialTimezone={initialTimezone}
        />
      );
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
          <p className="mt-1 text-xs text-neutral-500">Accounts you connect here are yours alone, not the workspace’s.</p>
          <div className="mt-6">
            <GoogleCalendarCard workspaceId={workspaceId} notice={googleCalendarNotice} />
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
    case 'billing':
      return billingPanel ?? null;
    default:
      return null;
  }
});

export function WorkspaceSettingsClient(props: {
  workspaceId: string;
  initialPopupModelId: string | null;
  initialDashboardModelId: string | null;
  initialKnowledgeDocs: KnowledgeDocumentRow[];
  initialParticipantEmailsEnabled: boolean;
  initialWeeklyDigestEnabled: boolean;
  initialTimezone: string | null;
  /** Section to open first (`?section=`), if it is one of the tabs. */
  initialSection?: string;
  /** Settings → Billing content; the tab exists only when this is set. */
  billingPanel?: ReactNode;
  /** `?calendar=` from the Google Calendar connect callback, shown once on the Integrations tab. */
  googleCalendarNotice?: string;
}) {
  const {
    workspaceId,
    initialPopupModelId,
    initialDashboardModelId,
    initialKnowledgeDocs,
    initialParticipantEmailsEnabled,
    initialWeeklyDigestEnabled,
    initialTimezone,
    initialSection,
    billingPanel,
    googleCalendarNotice,
  } = props;
  const nav = useMemo(() => (billingPanel ? [...NAV, BILLING_NAV] : NAV), [billingPanel]);
  const [section, setSection] = useState<SettingsSectionId>(
    () => nav.find((item) => item.id === initialSection)?.id ?? 'ai'
  );

  const mainProps = useMemo(
    () => ({
      section,
      workspaceId,
      initialPopupModelId,
      initialDashboardModelId,
      initialKnowledgeDocs,
      initialParticipantEmailsEnabled,
      initialWeeklyDigestEnabled,
      initialTimezone,
      billingPanel,
      googleCalendarNotice,
    }),
    [
      section,
      workspaceId,
      initialPopupModelId,
      initialDashboardModelId,
      initialKnowledgeDocs,
      initialParticipantEmailsEnabled,
      initialWeeklyDigestEnabled,
      initialTimezone,
      billingPanel,
      googleCalendarNotice,
    ]
  );

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col bg-white px-4 pb-8 pt-5 sm:px-6 sm:pt-6 lg:px-8">
      {nav.length > 1 ? <SettingsSectionTabs items={nav} active={section} onSelect={setSection} /> : null}
      <div className="paper-scrollbar-hidden min-h-0 flex-1 overflow-y-auto">
        <SettingsMain {...mainProps} />
      </div>
    </div>
  );
}
