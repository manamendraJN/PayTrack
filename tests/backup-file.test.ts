import { describe, expect, it } from "vitest";
import { findAccount, parseBackupFile } from "../src/lib/backup-file";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const single = (uid: string, withSettings: boolean, days: number) => ({
  format: "paytrack-backup",
  version: 1,
  exported_at: "2026-12-03T11:21:25Z",
  settings: withSettings ? { user_id: uid, currency: "ILS" } : null,
  attendance: Array.from({ length: days }, () => ({ user_id: uid })),
  categories: [{ user_id: uid }],
  rate_periods: [],
  transactions: [],
  month_closings: [],
  month_allocations: [],
});

describe("backup files", () => {
  it("reads the older nightly format (one backup per line)", () => {
    const text = [JSON.stringify(single(A, false, 1)), JSON.stringify(single(B, true, 0))].join("\n") + "\n";
    const p = parseBackupFile(text);
    expect(p.kind).toBe("full");
    if (p.kind !== "full") return;
    expect(p.accounts.map((a) => a.id)).toEqual([A, B]); // owner found even without settings
    expect(findAccount(p, { id: A })?.attendance).toHaveLength(1);
    expect(findAccount(p, { id: B })?.attendance).toHaveLength(0);
    expect(findAccount(p, { id: "someone-else" })).toBeNull();
  });

  it("reads single and full backups, with or without a BOM / CRLF", () => {
    expect(parseBackupFile("﻿" + JSON.stringify(single(A, true, 2))).kind).toBe("single");
    const full = { format: "paytrack-full-backup", accounts: [{ id: A, email: "a@x.com", backup: single(A, true, 3) }] };
    const p = parseBackupFile(JSON.stringify(full, null, 2).replace(/\n/g, "\r\n"));
    expect(findAccount(p, { email: "A@X.com" })?.attendance).toHaveLength(3);
  });

  it("rejects other files", () => {
    expect(() => parseBackupFile("hello")).toThrow(/not a PayTrack backup/);
    expect(() => parseBackupFile('{"a":1}')).toThrow(/not a PayTrack backup/);
  });
});
