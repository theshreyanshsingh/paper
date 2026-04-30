import { auth } from '@/auth';
import { DashboardHome } from '@/components/dashboard/workspace-dashboard';

function greetingNameFromSession(name: string | null | undefined, email: string | null | undefined) {
  const t = name?.trim();
  if (t) {
    return t.split(/\s+/)[0] ?? t;
  }
  const e = email?.trim();
  if (e) {
    const local = e.split('@')[0];
    if (local) return local;
  }
  return null;
}

export default async function DashboardPage() {
  const session = await auth();
  const greetingName = greetingNameFromSession(session?.user?.name, session?.user?.email);
  return <DashboardHome greetingName={greetingName} />;
}
