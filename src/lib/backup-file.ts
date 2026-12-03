/**
 * Reads every backup format PayTrack has produced:
 *  - single account:  { "format": "paytrack-backup", ... }
 *  - all accounts:    { "format": "paytrack-full-backup", "accounts": [...] }
 *  - older nightly files: one single-account backup per line
 */

export interface SingleBackup {
  format: "paytrack-backup";
  exported_at?: string;
  settings?: { user_id?: string } | null;
  attendance?: { user_id?: string }[];
  transactions?: { user_id?: string }[];
  categories?: { user_id?: string }[];
  rate_periods?: { user_id?: string }[];
  account?: { id?: string; email?: string | null };
}

export interface BackupAccount {
  id: string | null;
  email: string | null;
  backup: SingleBackup;
}

export type ParsedBackup =
  | { kind: "single"; backup: SingleBackup; exported_at?: string }
  | { kind: "full"; accounts: BackupAccount[]; exported_at?: string };

/** The account a single backup was taken from (its rows carry the user id). */
export function backupOwner(b: SingleBackup): string | null {
  return (
    b.account?.id ??
    b.settings?.user_id ??
    b.attendance?.[0]?.user_id ??
    b.categories?.[0]?.user_id ??
    b.rate_periods?.[0]?.user_id ??
    b.transactions?.[0]?.user_id ??
    null
  );
}

const isSingle = (x: unknown): x is SingleBackup => (x as SingleBackup)?.format === "paytrack-backup";

export function parseBackupFile(text: string): ParsedBackup {
  const trimmed = text.replace(/^﻿/, "").trim();
  try {
    const doc = JSON.parse(trimmed);
    if (isSingle(doc)) return { kind: "single", backup: doc, exported_at: doc.exported_at };
    if (doc?.format === "paytrack-full-backup" && Array.isArray(doc.accounts)) {
      return { kind: "full", accounts: doc.accounts, exported_at: doc.exported_at };
    }
  } catch {
    // older nightly format: one JSON document per line
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    const docs = lines.map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    });
    if (docs.length > 0 && docs.every(isSingle)) {
      return {
        kind: "full",
        accounts: docs.map((b) => ({ id: backupOwner(b), email: b.account?.email ?? null, backup: b })),
        exported_at: docs[0].exported_at,
      };
    }
  }
  throw new Error("This file is not a PayTrack backup.");
}

/** Pick the account in a backup that belongs to the given user. */
export function findAccount(parsed: ParsedBackup, user: { id?: string; email?: string | null }): SingleBackup | null {
  if (parsed.kind === "single") return parsed.backup;
  const email = user.email?.toLowerCase();
  const match =
    parsed.accounts.find((a) => a.id && a.id === user.id) ??
    parsed.accounts.find((a) => email && a.email?.toLowerCase() === email) ??
    (parsed.accounts.length === 1 ? parsed.accounts[0] : null);
  return match?.backup ?? null;
}
