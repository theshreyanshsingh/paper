import { mktContainer, mktSerifTitle } from '@/lib/marketing';

type Props = { params: Promise<{ workspaceId: string }> };

export default async function WorkspaceHome({ params }: Props) {
  const { workspaceId } = await params;
  return (
    <div className={`${mktContainer} bg-white p-6 text-sm text-neutral-900 sm:p-8`}>
      <h1 className={`${mktSerifTitle} text-xl sm:text-2xl`}>Workspace {workspaceId}</h1>
      <p className="mt-2 font-sans text-sm text-neutral-800">
        Meetings, transcripts, and settings render here. Wire session + data next.
      </p>
    </div>
  );
}
