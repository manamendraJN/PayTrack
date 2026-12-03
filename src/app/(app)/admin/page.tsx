"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Ban,
  CheckCircle2,
  Database,
  Download,
  KeyRound,
  Plus,
  RefreshCcw,
  ShieldCheck,
  Trash2,
  Upload,
  UserCog,
  Users,
} from "lucide-react";
import { notFound } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { AdminUserRow } from "@/app/api/admin/users/route";
import { useIsSuperAdmin } from "@/components/app-shell";
import { useConfirm } from "@/components/providers";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  StatCard,
  TableWrap,
  num,
  td,
  th,
} from "@/components/ui";
import { fmtDate, fmtDateTime, fmtMoney, todayISO } from "@/lib/format";
import { usePrefs, useUser } from "@/lib/queries";
import { cn, downloadBlob } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* API helpers                                                                 */
/* -------------------------------------------------------------------------- */

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as T;
}

const qkAdmin = { users: ["admin", "users"] as const, log: ["admin", "log"] as const };

function useAdminUsers() {
  return useQuery({ queryKey: qkAdmin.users, queryFn: () => api<{ me: string; users: AdminUserRow[] }>("/api/admin/users") });
}

function useAdminAction<TArgs>(fn: (a: TArgs) => Promise<unknown>, success: string | ((a: TArgs) => string)) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_r, args) => {
      qc.invalidateQueries({ queryKey: ["admin"] });
      toast.success(typeof success === "function" ? success(args) : success);
    },
    onError: (e) => toast.error((e as Error).message),
  });
}

/* -------------------------------------------------------------------------- */

type Tab = "users" | "backups" | "activity";

export default function AdminPage() {
  const { isLoading } = useUser();
  const isAdmin = useIsSuperAdmin();
  const [tab, setTab] = useState<Tab>("users");

  if (isLoading) return <Skeleton className="h-96" />;
  if (!isAdmin) notFound();

  return (
    <>
      <PageHeader
        title="Administration"
        description={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4" aria-hidden /> Super admin area — visible only to you.
          </span>
        }
      />
      <Segmented
        label="Admin section"
        value={tab}
        onChange={setTab}
        className="mb-4"
        options={[
          { value: "users", label: "Users" },
          { value: "backups", label: "Backups" },
          { value: "activity", label: "Activity log" },
        ]}
      />
      {tab === "users" && <UsersTab />}
      {tab === "backups" && <BackupsTab />}
      {tab === "activity" && <ActivityTab />}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Users                                                                       */
/* -------------------------------------------------------------------------- */

function UsersTab() {
  const { tz, currency, timeFormat } = usePrefs();
  const q = useAdminUsers();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState<AdminUserRow | null>(null);
  const users = q.data?.users ?? [];
  const me = q.data?.me;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Accounts" value={users.length} icon={<Users className="h-4 w-4" />} tone="primary" loading={q.isLoading} />
        <StatCard label="Working right now" value={users.filter((u) => u.open_shift).length} tone="success" loading={q.isLoading} />
        <StatCard label="Blocked" value={users.filter((u) => u.banned).length} tone={users.some((u) => u.banned) ? "warning" : "neutral"} loading={q.isLoading} />
        <StatCard label="Super admins" value={users.filter((u) => u.role === "super_admin").length} loading={q.isLoading} />
      </div>

      <Card>
        <CardHeader
          title="Accounts"
          description="Everyone who can sign in to PayTrack"
          action={
            <>
              <Button size="sm" variant="ghost" onClick={() => q.refetch()} aria-label="Refresh">
                <RefreshCcw className={cn("h-4 w-4", q.isFetching && "animate-spin")} aria-hidden />
              </Button>
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus className="h-4 w-4" aria-hidden /> Add account
              </Button>
            </>
          }
        />
        <div className="mt-3">
          {q.isLoading ? (
            <div className="space-y-2 p-5">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          ) : q.isError ? (
            <div className="p-5">
              <Alert tone="danger" title="Couldn't load accounts">
                {(q.error as Error).message}
              </Alert>
            </div>
          ) : users.length === 0 ? (
            <EmptyState title="No accounts" />
          ) : (
            <>
              <ul className="divide-y divide-border border-t border-border md:hidden">
                {users.map((u) => (
                  <li key={u.id} className="flex items-center justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{u.display_name || u.email}</p>
                      <p className="truncate text-xs text-muted">{u.email}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <UserBadges u={u} me={me} />
                      </div>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setManaging(u)}>
                      Manage
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="hidden md:block">
                <TableWrap>
                  <thead>
                    <tr>
                      <th className={th}>Account</th>
                      <th className={th}>Status</th>
                      <th className={th}>Last sign-in</th>
                      <th className={cn(th, "text-right")}>Days recorded</th>
                      <th className={th}>Last work day</th>
                      <th className={cn(th, "text-right")}>Total salary</th>
                      <th className={cn(th, "text-right")}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id} className={cn("hover:bg-subtle/50", u.banned && "opacity-70")}>
                        <td className={td}>
                          <p className="font-medium">{u.display_name || "—"}</p>
                          <p className="text-xs text-muted">{u.email}</p>
                        </td>
                        <td className={td}>
                          <span className="flex flex-wrap gap-1">
                            <UserBadges u={u} me={me} />
                          </span>
                        </td>
                        <td className={cn(td, "text-muted")}>{u.last_sign_in_at ? fmtDateTime(u.last_sign_in_at, tz, timeFormat) : "Never"}</td>
                        <td className={cn(td, num)}>{u.attendance_count}</td>
                        <td className={td}>{u.last_work_date ? fmtDate(u.last_work_date) : "—"}</td>
                        <td className={cn(td, num)}>{fmtMoney(Math.round(u.total_salary * 100), currency)}</td>
                        <td className={cn(td, "text-right")}>
                          <Button size="sm" variant="outline" onClick={() => setManaging(u)}>
                            <UserCog className="h-4 w-4" aria-hidden /> Manage
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              </div>
            </>
          )}
        </div>
      </Card>

      {adding && <AddUserDialog onClose={() => setAdding(false)} />}
      {managing && <ManageUserDialog user={managing} isSelf={managing.id === me} onClose={() => setManaging(null)} />}
    </div>
  );
}

function UserBadges({ u, me }: { u: AdminUserRow; me?: string }) {
  return (
    <>
      {u.id === me && <Badge tone="primary">You</Badge>}
      {u.role === "super_admin" && (
        <Badge tone="primary">
          <ShieldCheck className="h-3 w-3" aria-hidden /> Super admin
        </Badge>
      )}
      {u.banned ? <Badge tone="danger">Blocked</Badge> : <Badge tone="success">Active</Badge>}
      {u.open_shift && <Badge tone="success">Working now</Badge>}
    </>
  );
}

function AddUserDialog({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = useAdminAction(
    () => api("/api/admin/users", { method: "POST", body: JSON.stringify({ email, password, displayName: name }) }),
    `Account created for ${email}`,
  );
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title="Add account"
      description="The person can sign in right away with this email and password."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-user" loading={create.isPending}>Create account</Button>
        </>
      }
    >
      <form
        id="add-user"
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setError("Enter a valid email address.");
          if (password.length < 10) return setError("The password must be at least 10 characters.");
          setError(null);
          create.mutate(undefined, { onSuccess: onClose });
        }}
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Email" required>
          {(p) => <Input {...p} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Display name">
          {(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Temporary password" required hint="At least 10 characters. They can change it in Settings → Account.">
          {(p) => (
            <div className="flex gap-2">
              <Input {...p} type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="font-mono" />
              <Button variant="outline" onClick={() => setPassword(generatePassword())}>Generate</Button>
            </div>
          )}
        </Field>
      </form>
    </Dialog>
  );
}

function generatePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
  const bytes = crypto.getRandomValues(new Uint32Array(16));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function ManageUserDialog({ user, isSelf, onClose }: { user: AdminUserRow; isSelf: boolean; onClose: () => void }) {
  const confirm = useConfirm();
  const { tz } = usePrefs();
  const [name, setName] = useState(user.display_name ?? "");
  const [password, setPassword] = useState("");
  const [danger, setDanger] = useState<null | "wipe" | "delete">(null);
  const [typed, setTyped] = useState("");
  const label = user.email ?? user.id;

  const patch = (body: Record<string, unknown>) =>
    api(`/api/admin/users/${user.id}`, { method: "PATCH", body: JSON.stringify(body) });

  const rename = useAdminAction(() => patch({ action: "rename", displayName: name }), "Name updated");
  const resetPw = useAdminAction(() => patch({ action: "password", password }), "Password changed");
  const ban = useAdminAction((b: boolean) => patch({ action: b ? "ban" : "unban" }), (b) => (b ? "Account blocked" : "Account unblocked"));
  const role = useAdminAction(
    (r: "super_admin" | "user") => patch({ action: "role", role: r }),
    (r) => (r === "super_admin" ? "Now a super admin (takes effect at their next sign-in)" : "Super admin role removed"),
  );
  const wipe = useAdminAction(() => patch({ action: "wipe" }), "All data for this account was deleted");
  const del = useAdminAction(() => api(`/api/admin/users/${user.id}`, { method: "DELETE" }), "Account deleted");
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      const data = await api<object>(`/api/admin/backup?user=${user.id}`);
      const slug = (user.email ?? user.id).replace(/[^a-z0-9]+/gi, "-");
      downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `paytrack-backup-${slug}-${todayISO(tz)}.json`);
      toast.success("Backup downloaded");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Dialog open onClose={onClose} size="lg" title={user.display_name || label} description={user.email ?? undefined}>
      <div className="space-y-5">
        <div className="flex flex-wrap gap-1.5">
          <UserBadges u={user} me={isSelf ? user.id : undefined} />
          <Badge>{user.attendance_count} days recorded</Badge>
          <Badge>{user.transaction_count} transactions</Badge>
        </div>

        <section className="grid gap-3 sm:grid-cols-2">
          <form
            className="space-y-2 rounded-xl border border-border p-4"
            onSubmit={(e) => {
              e.preventDefault();
              rename.mutate(undefined);
            }}
          >
            <Field label="Display name">{(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}</Field>
            <Button type="submit" size="sm" variant="outline" loading={rename.isPending} disabled={name === (user.display_name ?? "")}>
              Save name
            </Button>
          </form>
          <form
            className="space-y-2 rounded-xl border border-border p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (password.length < 10) return toast.error("Use at least 10 characters.");
              resetPw.mutate(undefined, { onSuccess: () => setPassword("") });
            }}
          >
            <Field label="Set a new password">
              {(p) => (
                <div className="flex gap-2">
                  <Input {...p} value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} className="font-mono" />
                  <Button variant="ghost" onClick={() => setPassword(generatePassword())}>Generate</Button>
                </div>
              )}
            </Field>
            <Button type="submit" size="sm" variant="outline" loading={resetPw.isPending} disabled={!password}>
              <KeyRound className="h-4 w-4" aria-hidden /> Change password
            </Button>
          </form>
        </section>

        <section className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={download} loading={downloading}>
            <Download className="h-4 w-4" aria-hidden /> Download backup
          </Button>
          {!isSelf && (
            <Button
              variant="outline"
              loading={ban.isPending}
              onClick={async () => {
                const blocking = !user.banned;
                const ok = await confirm({
                  title: blocking ? `Block ${label}?` : `Unblock ${label}?`,
                  description: blocking ? "They won't be able to sign in or use the app until you unblock them. Their data is kept." : "They will be able to sign in again.",
                  confirmText: blocking ? "Block" : "Unblock",
                  tone: blocking ? "danger" : "primary",
                });
                if (ok) ban.mutate(blocking, { onSuccess: onClose });
              }}
            >
              {user.banned ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <Ban className="h-4 w-4" aria-hidden />}
              {user.banned ? "Unblock" : "Block"}
            </Button>
          )}
          {!isSelf && (
            <Button
              variant="outline"
              loading={role.isPending}
              onClick={async () => {
                const promote = user.role !== "super_admin";
                const ok = await confirm({
                  title: promote ? `Make ${label} a super admin?` : `Remove super admin from ${label}?`,
                  description: promote ? "They will be able to manage every account, including yours, and all backups." : "They will become a normal user.",
                  confirmText: promote ? "Make super admin" : "Remove role",
                  tone: promote ? "danger" : "primary",
                });
                if (ok) role.mutate(promote ? "super_admin" : "user", { onSuccess: onClose });
              }}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden />
              {user.role === "super_admin" ? "Remove super admin" : "Make super admin"}
            </Button>
          )}
        </section>

        <section className="rounded-xl border border-danger-solid/40 p-4">
          <p className="text-sm font-semibold text-danger">Danger zone</p>
          <p className="mt-1 text-sm text-muted">Download a backup first. These actions cannot be undone.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" className="text-danger" onClick={() => { setDanger("wipe"); setTyped(""); }}>
              <Trash2 className="h-4 w-4" aria-hidden /> Delete all data
            </Button>
            {!isSelf && (
              <Button variant="danger" onClick={() => { setDanger("delete"); setTyped(""); }}>
                <Trash2 className="h-4 w-4" aria-hidden /> Delete account
              </Button>
            )}
          </div>
          {danger && (
            <div className="mt-4 space-y-2">
              <p className="text-sm">
                {danger === "wipe"
                  ? "All attendance, salary, allocations and transactions of this account will be deleted. The login stays."
                  : "The login and every record of this account will be deleted permanently."}{" "}
                Type <strong className="break-all">{label}</strong> to confirm.
              </p>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type the email to confirm" autoComplete="off" />
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => setDanger(null)}>Cancel</Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={typed.trim() !== label}
                  loading={wipe.isPending || del.isPending}
                  onClick={() => (danger === "wipe" ? wipe.mutate(undefined, { onSuccess: onClose }) : del.mutate(undefined, { onSuccess: onClose }))}
                >
                  {danger === "wipe" ? "Delete all data" : "Delete account"}
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Backups                                                                     */
/* -------------------------------------------------------------------------- */

interface SingleBackup {
  format: "paytrack-backup";
  exported_at?: string;
  attendance?: unknown[];
  transactions?: unknown[];
  account?: { email?: string | null };
}
interface FullBackup {
  format: "paytrack-full-backup";
  exported_at?: string;
  accounts: { id: string; email: string | null; backup: SingleBackup }[];
}

function BackupsTab() {
  const { tz } = usePrefs();
  const users = useAdminUsers();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ name: string; data: SingleBackup | FullBackup } | null>(null);
  const [source, setSource] = useState(0);
  const [target, setTarget] = useState("");

  const downloadAll = async () => {
    setBusy(true);
    try {
      const data = await api<FullBackup>("/api/admin/backup?user=all");
      downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `paytrack-full-backup-${todayISO(tz)}.json`);
      toast.success(`Full backup downloaded (${data.accounts.length} accounts)`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (data?.format !== "paytrack-backup" && data?.format !== "paytrack-full-backup") throw new Error();
      setFile({ name: f.name, data });
      setSource(0);
    } catch {
      toast.error("That file isn't a PayTrack backup.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const chosen: SingleBackup | null = !file ? null : file.data.format === "paytrack-full-backup" ? file.data.accounts[source]?.backup ?? null : file.data;
  const targetUser = users.data?.users.find((u) => u.id === target);

  const restore = useMutation({
    mutationFn: () => api<Record<string, number>>("/api/admin/backup", { method: "POST", body: JSON.stringify({ userId: target, backup: chosen }) }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast.success(`Restored ${r.attendance} attendance records and ${r.transactions} transactions.`);
      setFile(null);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Download backups" description="JSON files that can be restored here or from a user's own Settings page." icon={<Database className="h-5 w-5" />} />
        <CardBody className="flex flex-wrap gap-2">
          <Button onClick={downloadAll} loading={busy}>
            <Download className="h-4 w-4" aria-hidden /> Full backup (all accounts)
          </Button>
          <p className="w-full text-xs text-muted">Single-account backups are under Users → Manage.</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Restore a backup" description="Restores into an account that has no records yet. Use “Delete all data” on the account first if needed." icon={<Upload className="h-5 w-5" />} />
        <CardBody className="space-y-4">
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => e.target.files?.[0] && pickFile(e.target.files[0])} />
          <Button variant="outline" onClick={() => fileRef.current?.click()}>
            <Upload className="h-4 w-4" aria-hidden /> {file ? `File: ${file.name}` : "Choose backup file"}
          </Button>

          {file && (
            <div className="grid gap-3 md:grid-cols-2">
              {file.data.format === "paytrack-full-backup" && (
                <Field label="Account in the backup file">
                  {(p) => (
                    <Select {...p} value={source} onChange={(e) => setSource(Number(e.target.value))}>
                      {file.data.format === "paytrack-full-backup" &&
                        file.data.accounts.map((a, i) => (
                          <option key={a.id} value={i}>
                            {a.email ?? a.id} ({a.backup.attendance?.length ?? 0} days)
                          </option>
                        ))}
                    </Select>
                  )}
                </Field>
              )}
              <Field label="Restore into account">
                {(p) => (
                  <Select {...p} value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">Choose…</option>
                    {(users.data?.users ?? []).map((u) => (
                      <option key={u.id} value={u.id} disabled={u.attendance_count > 0 || u.transaction_count > 0}>
                        {u.email}
                        {u.attendance_count > 0 || u.transaction_count > 0 ? " — has data" : " — empty"}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {chosen && (
                <p className="text-sm text-muted md:col-span-2">
                  {chosen.attendance?.length ?? 0} attendance records, {chosen.transactions?.length ?? 0} transactions
                  {chosen.exported_at ? `, saved ${fmtDate(chosen.exported_at.slice(0, 10))}` : ""}.
                </p>
              )}
              <div className="md:col-span-2">
                <Button
                  disabled={!target || !chosen}
                  loading={restore.isPending}
                  onClick={async () => {
                    const ok = await confirm({
                      title: `Restore into ${targetUser?.email}?`,
                      description: "The account's rates, categories and settings will be replaced by the backup's.",
                      confirmText: "Restore",
                    });
                    if (ok) restore.mutate();
                  }}
                >
                  Restore backup
                </Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      <Alert tone="primary" icon={<ShieldCheck className="h-5 w-5" />} title="Automatic nightly backups">
        The GitHub Actions job saves an encrypted backup of every account each night. Open your repository’s <strong>Actions → Nightly database backup</strong> to see runs, run it manually, or download a backup.
      </Alert>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Activity log                                                                */
/* -------------------------------------------------------------------------- */

const ACTION_LABEL: Record<string, string> = {
  create_user: "Created account",
  reset_password: "Changed password",
  block_user: "Blocked account",
  unblock_user: "Unblocked account",
  wipe_data: "Deleted all data",
  rename_user: "Renamed account",
  change_role: "Changed role",
  delete_user: "Deleted account",
  download_backup: "Downloaded backup",
  download_full_backup: "Downloaded full backup",
  restore_backup: "Restored backup",
};

function ActivityTab() {
  const { tz, timeFormat } = usePrefs();
  const q = useQuery({
    queryKey: qkAdmin.log,
    queryFn: () =>
      api<{ entries: { id: number; admin_email: string | null; action: string; target_email: string | null; details: Record<string, unknown> | null; created_at: string }[] }>(
        "/api/admin/log",
      ),
  });
  const entries = q.data?.entries ?? [];
  return (
    <Card>
      <CardHeader title="Admin activity" description="Every action taken in this area" icon={<Activity className="h-5 w-5" />} />
      <div className="mt-3">
        {q.isLoading ? (
          <Skeleton className="mx-5 mb-5 h-40" />
        ) : entries.length === 0 ? (
          <EmptyState title="No admin actions yet" />
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 md:px-5">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {ACTION_LABEL[e.action] ?? e.action}
                    {e.target_email && <span className="font-normal text-muted"> · {e.target_email}</span>}
                  </p>
                  <p className="text-xs text-muted">by {e.admin_email ?? "unknown"}</p>
                </div>
                <p className="text-xs text-muted tabular">{fmtDateTime(e.created_at, tz, timeFormat)}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
