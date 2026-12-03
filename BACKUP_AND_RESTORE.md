# Backup and restore

PayTrack keeps three kinds of backup. All of them are free.

| Backup | When | Who | Where it's kept |
|---|---|---|---|
| Nightly automatic backup | Every night at about 02:00 (Israel time) | Automatic | GitHub → Actions (90 days), or forever on the `backups` branch if you turn that on |
| My backup | Whenever you click | Any user | Your computer |
| Full backup (all accounts) | Whenever you click | Super admin | Your computer |

Restoring only works into an **empty account** (no attendance, transactions or saved months), so a restore can never overwrite existing data.

---

## 1. Set up the nightly backup (one time)

1. In GitHub, open the repository → **Settings → Secrets and variables → Actions**.
2. On the **Secrets** tab, click **New repository secret** and add:
   - **`SUPABASE_DB_URL`**: in Supabase, click **Connect** and copy the **Session pooler** connection string. Put your database password in place of `[YOUR-PASSWORD]`.
   - **`BACKUP_PASSPHRASE`**: any long password you choose. **Save it in your password manager.** Without it, the backups can't be opened.
3. Optional: to keep every backup forever, open the **Variables** tab and add **`BACKUP_TO_BRANCH`** = `true`. Only do this if the repository is **private**.
4. Test it: **Actions → Nightly database backup → Run workflow**. A green ✓ means it worked.

### Does it run by itself?

Yes. Once the two secrets are set, GitHub runs the backup **automatically every night at about 02:00 Israel time**. There's nothing else to turn on.

- **Check it's working:** open **GitHub → Actions → Nightly database backup**. Each night adds a new run marked *scheduled*, with a green ✓.
- **If a run fails,** GitHub emails you.
- **Late starts are normal.** GitHub sometimes starts scheduled runs 10–30 minutes after the set time when it's busy.
- **Public repositories:** if a public repository gets no commits for 60 days, GitHub pauses scheduled jobs and emails you. Turn it back on with **Actions → Nightly database backup → Enable workflow**. Private repositories don't have this limit.
- **Run one now:** **Actions → Nightly database backup → Run workflow** makes an extra backup any time.

> If the run fails with `could not translate host name`, your database password contains special characters such as `@`, `#` or `$`. Reset the database password in **Supabase → Project Settings → Database** to one with only letters and numbers, then update the `SUPABASE_DB_URL` secret.

---

## 2. Make a backup by hand

**Your own data (any user)**
**Settings → Backup & data → Download backup**. This saves `paytrack-backup-YYYY-MM-DD.json`.

**One account (super admin)**
**Administration → Users → Manage** (on the account) **→ Download backup**.

**Every account (super admin)**
**Administration → Backups → Full backup (all accounts)**. This saves `paytrack-full-backup-YYYY-MM-DD.json`.

Keep the files somewhere other than this computer, for example Google Drive.

---

## 3. Get a nightly backup file

1. In GitHub, open **Actions → Nightly database backup** and click a run.
2. Scroll to **Artifacts** at the bottom and download **paytrack-backup-YYYY-MM-DD**. You get a `.zip`.
   - If you turned on `BACKUP_TO_BRANCH`, you can also switch to the `backups` branch and download the file from the `backups/` folder.
3. Right-click the `.zip` → **Extract All**. Inside is `paytrack-backup-YYYY-MM-DD.tar.gz.gpg`, which is encrypted.
4. Right-click in that folder → **Open Git Bash here**, then run (use your file's date):

   ```bash
   gpg --decrypt paytrack-backup-2026-12-03.tar.gz.gpg > backup.tar.gz
   tar -xzf backup.tar.gz
   ```

   Enter your `BACKUP_PASSPHRASE` when asked.
5. You now have two files:
   - **`paytrack-YYYY-MM-DD.json`**: the backup you restore in the app (every account in one file).
   - **`paytrack-YYYY-MM-DD.sql`**: a complete database copy, for emergencies only (see section 6).

The app's file picker only shows `.json` files. You must extract and decrypt the nightly file first, or it won't appear.

---

## 4. Restore your own data (any user)

Works with any backup file: your own, a full backup, or a nightly backup. From files with several accounts, the app picks your account automatically.

1. Make sure the account is empty. In a brand-new account it already is.
2. **Settings → Backup & data → Choose backup file**, then pick the `.json` file.
3. Check the summary (date and number of days) and click **Restore**.

If you see "only possible into an empty account", the account already has data. Ask the super admin to clear it first (section 5).

---

## 5. Restore any account (super admin)

1. If the target account has data, clear it first. **Download a backup of it before you do.**
   **Administration → Users → Manage → Delete all data**, type the email to confirm.
2. **Administration → Backups → Choose backup file**, then pick the `.json` file.
3. If the file holds several accounts, choose one under **Account in the backup file**.
4. Under **Restore into account**, choose the target account. Accounts that still have data are greyed out.
5. Click **Restore backup** and confirm.

The restore brings back:
- the account's settings, hourly rates and categories;
- all attendance, with the exact salary amounts that were saved;
- monthly allocations and all transactions.

Every restore is recorded under **Administration → Activity log**.

---

## 6. Disaster recovery: move to a new Supabase project

Use this if the Supabase project is deleted, paused for more than 90 days, or broken.

1. Create a new Supabase project in the **Europe** region.
2. In its **SQL Editor**, run every file in `supabase/migrations/` **in name order**:
   1. `20261203000000_paytrack_schema.sql`
   2. `20261203010000_israel_saturday_only.sql`
   3. `20261204000000_super_admin.sql`
   4. `20261204010000_fix_new_user_signup.sql`
3. Create the accounts again: **Authentication → Users → Add user** (tick **Auto Confirm User**), using the same emails as before.
4. Make yourself super admin again:

   ```sql
   update auth.users
      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"super_admin"}'
    where email = 'you@example.com';
   ```

5. Put the new project's URL and keys in `.env` and in Vercel, then restart or redeploy the app.
6. Sign in, then restore each account from the latest `.json` backup (section 5). Matching is by account, so pick the right account from the file for each user.
7. Update the GitHub secret `SUPABASE_DB_URL` to the new project's connection string.

The `.sql` file is a standard PostgreSQL dump of the app's tables. It's only needed if a `.json` backup can't be used. Restoring it needs database know-how, because account IDs in a new project are different.

---

## Good habits

- Download a **full backup once a month** and keep it in a second place, such as Google Drive.
- **Always download a backup before** using **Delete all data** or **Delete account**.
- Check **GitHub → Actions** now and then for a green ✓. GitHub emails you if a run fails.
- Never share `BACKUP_PASSPHRASE`, the database password or `SUPABASE_SECRET_KEY`, and never commit the `.env` file.
