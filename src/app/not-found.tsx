"use client";

import Link from "next/link";
import { t } from "@/lib/i18n";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-6 text-center">
      <div>
        <p className="text-sm font-semibold text-primary-text">404</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t("Page not found")}</h1>
        <p className="mt-2 text-sm text-muted">{t("The page you're looking for doesn't exist.")}</p>
        <Link
          href="/"
          className="mt-6 inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-medium text-primary-fg hover:bg-primary-hover"
        >
          {t("Back to dashboard")}
        </Link>
      </div>
    </main>
  );
}
