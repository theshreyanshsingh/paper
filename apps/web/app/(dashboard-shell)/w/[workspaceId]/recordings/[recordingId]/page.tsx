import { RecordingStatusClient } from './recording-status-client';

type Props = { params: Promise<{ workspaceId: string; recordingId: string }> };

export default async function RecordingPage({ params }: Props) {
  const { workspaceId, recordingId } = await params;
  return <RecordingStatusClient workspaceId={workspaceId} recordingId={recordingId} />;
}
