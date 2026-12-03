import { AppShell } from "@/components/app-shell";
import { ClientOnly } from "@/components/client-only";

/**
 * Everything behind sign-in is personal, time-dependent data fetched in the
 * browser, so the app shell renders on the client only (a skeleton is sent
 * from the server).
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <ClientOnly>
      <AppShell>{children}</AppShell>
    </ClientOnly>
  );
}
