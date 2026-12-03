"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const noop = () => () => {};

function ShellSkeleton() {
  return (
    <div className="min-h-dvh" aria-busy="true" aria-label="Loading PayTrack">
      <div className="fixed inset-y-0 left-0 hidden w-[84px] border-r border-border bg-surface md:block lg:w-64" />
      <div className="sticky top-0 h-14 border-b border-border bg-surface md:hidden" />
      <div className="mx-auto max-w-7xl space-y-4 px-4 pt-6 md:pl-[108px] lg:pl-[288px]">
        <div className="h-8 w-56 animate-pulse rounded-lg bg-subtle" />
        <div className="h-64 animate-pulse rounded-2xl bg-subtle" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-subtle" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Renders children only in the browser; the server sends a skeleton. */
export function ClientOnly({ children }: { children: ReactNode }) {
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  return mounted ? <>{children}</> : <ShellSkeleton />;
}
