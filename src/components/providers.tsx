"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import { Button, Dialog } from "@/components/ui";
import { setLang, storedLang, t, useLang } from "@/lib/i18n";

/* -------------------------------------------------------------------------- */
/* Confirm dialog (promise based)                                              */
/* -------------------------------------------------------------------------- */

interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmText?: string;
  cancelText?: string;
  tone?: "primary" | "danger";
}
type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;
const ConfirmContext = createContext<ConfirmFn>(async () => false);
export const useConfirm = () => useContext(ConfirmContext);

function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<(v: boolean) => void>(undefined);
  const confirm = useCallback<ConfirmFn>(
    (o) =>
      new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setOpts(o);
      }),
    [],
  );
  const close = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = undefined;
    setOpts(null);
  };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={Boolean(opts)}
        onClose={() => close(false)}
        title={opts?.title ?? ""}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => close(false)}>
              {opts?.cancelText ?? t("Cancel")}
            </Button>
            <Button variant={opts?.tone === "danger" ? "danger" : "primary"} onClick={() => close(true)} autoFocus>
              {opts?.confirmText ?? t("Confirm")}
            </Button>
          </>
        }
      >
        {opts?.description && <div className="text-sm text-muted">{opts.description}</div>}
      </Dialog>
    </ConfirmContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */
/* Language                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Re-mounts the app when the language changes, so every text and date on
 * screen is shown again in the new language. The page first renders in
 * English (same as the server), then switches to this device's language.
 */
function LangProvider({ children }: { children: ReactNode }) {
  const lang = useLang();
  useEffect(() => {
    const saved = storedLang();
    if (saved) setLang(saved);
  }, []);
  return <Fragment key={lang}>{children}</Fragment>;
}

/* -------------------------------------------------------------------------- */

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: true, // another device may have changed data
            refetchOnReconnect: true,
            retry: 1,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <LangProvider>
        <ConfirmProvider>{children}</ConfirmProvider>
      </LangProvider>
      <Toaster
        position="top-center"
        richColors
        closeButton
        toastOptions={{ style: { fontFamily: "var(--font-sans)" } }}
      />
    </QueryClientProvider>
  );
}
