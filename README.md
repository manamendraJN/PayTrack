# PayTrack

Personal attendance, salary, overtime and savings management. It's one responsive web app (desktop, tablet and phone) with one Supabase database, so every device sees the same data in real time.

- **Attendance**: one-tap check-in and check-out using server time. You can add or correct entries by hand, every edit is recorded in an audit history, and incomplete days are highlighted. Includes a calendar view and a table view.
- **Salary**: three-tier pay (first 8 h, the 9th and 10th hours, then everything after 10 h) with regular rates for Sunday – Friday and separate Saturday rates. Time is counted to the second. Each day's result is saved together with the rates used for it.
- **Rate history**: rates have effective dates, so changing them never silently changes past salaries. Recalculating is a separate action you run on purpose, and it's audited.
- **Monthly salary**: summaries, a day-by-day breakdown, and comparisons between months and years.
- **Allocation**: your salary is split into categories by percentage, and the total can't go over 100%. Each month's allocation is saved automatically after the month ends, so history keeps the percentages that applied at the time.
- **Savings tracker**: deposits, withdrawals, adjustments and transfers. Shows planned against actual amounts, category balances and growth over time.
- **Analytics**: interactive charts for salary, attendance, overtime and finances, with month and year filters, month comparison and category filters. Every chart also has a table view.
- **Reports**: 11 report types, exported as PDF, Excel (.xlsx) or CSV. Exported files are always in English, because the PDF font can't show Sinhala.
- **English and Sinhala (සිංහල)**: switch the language on the sign-in page or in **Settings → General → Language**. The choice is saved to your account, so it follows you to every device.
- **Security**: Supabase Auth, Row-Level Security on every table, validation inside the database, and an append-only audit log.
- **Backups**: a free nightly encrypted backup through GitHub Actions, plus one-click download and restore from inside the app.

## Tech

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · Supabase (Postgres, Auth, Realtime) · TanStack Query · Recharts · jsPDF · ExcelJS · Vitest + PGlite

## 1. Create the database (free)

1. Create a project at [supabase.com](https://supabase.com). Choose the **Europe** region (closest to Israel). Avoid **Auto**, which guesses from wherever your browser is at that moment.
2. Open **SQL Editor**, paste in the contents of [`supabase/migrations/20261203000000_paytrack_schema.sql`](supabase/migrations/20261203000000_paytrack_schema.sql) and click **Run**. If you use the Supabase CLI instead, run `supabase link` and then `supabase db push`.
   - If your database was created with the first version of that file (Sunday rates, LKR), also run [`supabase/migrations/20261203010000_israel_saturday_only.sql`](supabase/migrations/20261203010000_israel_saturday_only.sql) once. It's safe to run on any version.
   - Then run [`supabase/migrations/20261204000000_super_admin.sql`](supabase/migrations/20261204000000_super_admin.sql) to add the super admin features.
   - Then run [`supabase/migrations/20261214000000_multiple_shifts_per_day.sql`](supabase/migrations/20261214000000_multiple_shifts_per_day.sql). It lets shifts run past midnight and lets a new shift start any time after the previous one has finished, including on the same date.
   - Then run [`supabase/migrations/20261214010000_super_admin_open_account.sql`](supabase/migrations/20261214010000_super_admin_open_account.sql). It lets the super admin open any account and work with its data.
   - Then run [`supabase/migrations/20261214020000_language.sql`](supabase/migrations/20261214020000_language.sql). It saves each person's language choice (English or Sinhala) to their account.
3. Create your login: go to **Authentication → Users → Add user**, enter your email and a strong password, and tick **Auto Confirm User**.
4. Turn off public sign-ups: go to **Authentication → Sign In / Providers** and switch off **Allow new users to sign up**. After that, only accounts you create can sign in.
5. Make your account the super admin (see below).

## 2. Run locally

```bash
cp .env.example .env.local   # fill in URL + publishable key (Project Settings → API Keys)
npm install
npm run dev                  # http://localhost:3000
```

## 3. Deploy (free)

1. Push this repository to GitHub. A private repository is recommended.
2. Import it at [vercel.com](https://vercel.com) on the Hobby (free) plan.
3. Add the three environment variables from `.env.example`. `SUPABASE_SECRET_KEY` must **not** start with `NEXT_PUBLIC_`; it stays on the server.
4. In Vercel, go to **Project → Settings → Functions** and set the region to **Frankfurt (`fra1`)**, next to the database.
5. In Supabase, go to **Authentication → URL Configuration** and set **Site URL** to your Vercel URL.

On your phone, open the site and choose **Add to Home Screen**. It then opens like an app, with the check-in button in the bottom bar.

## Super admin

The super admin manages every account and all backups from **Administration** in the menu. Nobody else can see that this area exists: the menu item isn't shown to them, and the admin page and admin endpoints answer with an ordinary "Page not found".

What the super admin can do:
- **Open any account:** click **Open account** next to a user. Every page (dashboard, attendance, salary, savings, finance, settings) then shows that person's data, and you can check them in or out, add, edit and delete anything, just as they can. An orange banner shows whose account is open; click **Exit** to go back to your own. Opening only affects that browser tab. Each change appears in the record's history as made by you, and each opening is recorded in the activity log.
- **Accounts:** add accounts (with a generated temporary password), rename, set a new password, block or unblock, make or remove super admins, delete all of an account's data, or delete the account.
- **Backups:** download a backup of one account or of all accounts, and restore a backup into any empty account.
- **Activity log:** every admin action is recorded, and only super admins can read it.

The role is stored in the account's `app_metadata`, which only the server can change, so nobody can give it to themselves. Every admin request is checked again against the live account, so blocking someone or removing their role takes effect immediately.

### Make your account the super admin

1. Add `SUPABASE_SECRET_KEY` to `.env.local` and to Vercel. In Supabase it's under **Project Settings → API Keys → Secret keys**. The legacy `service_role` key also works, as `SUPABASE_SERVICE_ROLE_KEY`.
2. In the Supabase **SQL Editor**, run this with your own email:

   ```sql
   update auth.users
      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"super_admin"}'
    where email = 'you@example.com';
   ```

3. Sign out of PayTrack and sign in again. **Administration** now appears in your menu.

## 4. Backups (free)

Step-by-step instructions for making, opening and restoring backups are in **[BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md)**.

The Supabase free plan doesn't include automatic backups, and it pauses projects that sit idle. PayTrack covers both:

| Layer | What | Where | Retention |
|---|---|---|---|
| Nightly job | Encrypted `pg_dump` of the schema plus a PayTrack JSON backup | GitHub Actions artifact | 90 days |
| Permanent copy (optional) | Same encrypted file | `backups` branch of your repository | Unlimited |
| Manual | One-click JSON download | **Settings → Backup & data** | Wherever you keep it (e.g. Google Drive) |

The nightly database connection also keeps the free project active.

### Enable the nightly backup

In your GitHub repository, go to **Settings → Secrets and variables → Actions** and add:

- Secret **`SUPABASE_DB_URL`**: in Supabase, click **Connect** and copy the **Session pooler** URI (port 5432), with your database password filled in. GitHub runners only support IPv4, so use the pooler URI, not the direct connection.
- Secret **`BACKUP_PASSPHRASE`**: a long random passphrase. **Save it in your password manager.** Without it, the backups can't be decrypted.
- Variable **`BACKUP_TO_BRANCH`** = `true` (optional): keeps every backup forever on a `backups` branch. Only turn this on if the repository is private.

Then open **Actions → Nightly database backup → Run workflow** once to check that it works.

### Restore

```bash
# decrypt and unpack a backup
gpg --decrypt paytrack-backup-2026-12-03.tar.gz.gpg > backup.tar.gz
tar -xzf backup.tar.gz        # -> paytrack-2026-12-03.json + paytrack-2026-12-03.sql
```

**Recommended: restore through the app.** Set up a new Supabase project by following step 1, sign in, go to **Settings → Backup & data → Restore**, and choose the `.json` file. This restores settings, rates, attendance (with the exact saved salary values), allocations and transactions. It only works on an empty account, so it can never overwrite existing data.

The `.sql` file is a complete standard Postgres dump of the `public` schema. Use it to inspect your data or as a last resort.

### Free alternatives to Supabase

Supabase is the best fit here because it includes the database, login and real-time sync in one free service. The alternatives below only replace the database, so you'd have to build login and sync yourself:

- **Cloudflare D1** (SQLite) has free built-in point-in-time restore ("Time Travel") going back 7 days.
- **Neon** (Postgres) has a free restore window of only a few hours.

## Tests

```bash
npm test
```

- `tests/calc.test.ts` covers the salary engine: 8, 9, 10 and 11 hours, more than 11 hours, Saturday rates, Sunday and Friday at regular rates, partial hours, cent rounding, rate history, allocation and Israel time with daylight saving.
- `tests/db.test.ts` runs the real migration in an in-memory Postgres (PGlite). It checks that the database trigger gives exactly the same results as the TypeScript engine. It also covers duplicate and invalid entries, incomplete records, check-in and check-out, how history is preserved when rates change, the 100% allocation limit, month snapshots, transaction signs, RLS isolation between users, the read-only audit log, and a backup → restore round trip.

## How salary is calculated

For each completed day, the database:

1. Works out the day type from the work date, which is set in your time zone (Asia/Jerusalem by default). Saturday uses the Saturday rates; Sunday to Friday use the regular rates.
2. Finds the rate period whose effective date is the latest one on or before that work date.
3. Splits the seconds worked into tiers: normal (up to the basic hours, 8 by default), overtime level 1 (up to 10 h by default) and overtime level 2 (everything after that).
4. Calculates each tier as `rate × seconds ÷ 3600`, rounded to the cent (half away from zero). The day's total is the sum of the rounded tiers.
5. Saves the rates, tier hours and amounts on the attendance row. Dashboards, analytics and reports all read these saved values, so the figures match everywhere.
