export type SttSegment = {
  text: string;
  startMs: number;
  endMs: number;
  speakerLabel?: string;
};

type Source =
  | { kind: 'object'; r2ObjectKey: string }
  | { kind: 'recording'; r2Prefix: string; recordingId: string };

export async function transcribeSource(source: Source): Promise<SttSegment[]> {
  const provider = process.env.PAPER_STT_PROVIDER ?? 'dev';
  if (provider !== 'dev') {
    throw new Error(`Unsupported PAPER_STT_PROVIDER: ${provider}`);
  }
  const label = source.kind === 'recording' ? source.r2Prefix : source.r2ObjectKey;
  return [
    {
      text: `Dev transcript generated for ${label}. Configure PAPER_STT_PROVIDER to use a real STT backend.`,
      startMs: 0,
      endMs: 1500,
      speakerLabel: 'stt',
    },
  ];
}
