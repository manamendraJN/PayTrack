"use client";

import { Lock, Mail, ShieldCheck, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LangSwitch } from "@/components/lang-switch";
import { Alert, Button, Field, Input } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { getSupabase } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        setError(error.message === "Invalid login credentials" ? t("Incorrect email or password.") : errorMessage(error));
        return;
      }
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-background px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-primary text-primary-fg shadow-lg">
            <Wallet className="h-7 w-7" aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Sign in to PayTrack")}</h1>
          <p className="mt-1 text-sm text-muted">{t("Attendance, salary and savings in one place.")}</p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-card" noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label={t("Email")}>
            {(p) => (
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  {...p}
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-9"
                />
              </div>
            )}
          </Field>
          <Field label={t("Password")}>
            {(p) => (
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  {...p}
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-9"
                />
              </div>
            )}
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={loading} disabled={!email || !password}>
            {t("Sign in")}
          </Button>
        </form>
        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-muted">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> {t("Private account · data protected by row-level security")}
        </p>
        <div className="mt-4 flex justify-center">
          <LangSwitch />
        </div>
      </div>
    </main>
  );
}
