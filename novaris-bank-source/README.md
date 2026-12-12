# NOVARIS BANK — standalone Next.js application

This is a **complete, self-contained export** of the NOVARIS BANK digital-wallet
application (the service named "Profiles Users Transactions"), taken from the
latest workspace state. It can be installed, built and run without the IQX
platform.

---

## 1. What is in here

| Path | Contents |
| --- | --- |
| `src/app/` | App Router pages (`/`, `/provision`), global CSS, server actions (`actions.ts`, `request-actions.ts`), `layout.tsx` metadata/icons |
| `src/components/` | All UI: wallet dashboard, auth screen, transaction details, admin settings, money requests, live chat, Telegram support, theme switching, brand logo |
| `src/lib/` | Server-side logic: `auth.ts` (session JWT), `db.ts` (Prisma client + workspace isolation), `withdrawal.ts` (fees/percentage rules), `banks.ts`, `brand.ts` |
| `src/hooks/` | Client hooks (debounce, local storage, media query) |
| `src/instrumentation-client.js` | IQX preview guard — removable (see `MIGRATION-IQX.md`) |
| `prisma/schema.prisma` | Full data model: Organization, User, Transaction, WithdrawalPolicy, DepositCode, MoneyRequest + enums |
| `prisma/migrations/0_init/` | Initial SQL migration generated from the schema (new in this export) |
| `public/images/brand-logo.jpeg` | The NOVARIS BANK logo artwork (1080x1080), used byte-for-byte |
| `public/IQX.svg` | Legacy 2.5 MB asset, currently unreferenced — safe to delete |
| `.env.example` | Every environment variable the app needs |
| `package.json`, `bun.lock` | Dependencies and the exact resolved lockfile |
| `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `components.json` | TypeScript, Next, Tailwind (v4 via PostCSS), ESLint and shadcn-style config |
| `tmp-*.cjs` | One-off maintenance scripts from development (read-only queries) — safe to delete |

**Not included, by design:** `node_modules/`, `.next/`, `cache/`, `*.tsbuildinfo`,
`.git` history, the IQX `.env` (it was a symlink to `/run/iqx/env/...`) and any
secret values. **No database contents are included** — only the schema. The
production database was not modified.

---

## 2. Requirements

- **Bun** ≥ 1.1 (recommended; the lockfile is `bun.lock`) — or Node.js 20+ with npm.
  `package.json` uses Bun as the package manager/script runner in this project.
- **PostgreSQL 14+** (the schema uses enums, `BigInt` money columns and indexes).
- No other external service is required. Smartsupp live chat and Telegram support
  are optional, configurable at runtime by workspace admins.

---

## 3. Run it locally

```bash
# 1. install dependencies (also runs `prisma generate` via postinstall)
bun install

# 2. configure environment
cp .env.example .env
#    edit .env: set DATABASE_URL, AUTH_SECRET, FAIRMONEY_ROOT_KEY

# 3. create the database schema
bunx prisma migrate deploy     # applies prisma/migrations/0_init
#    (alternative while prototyping: bunx prisma db push)

# 4. start the dev server on http://localhost:3000
bun run dev
```

Production build:

```bash
bun run build      # next build
bun run start      # next start (listens on $PORT, default 3000)
```

Useful checks: `bun run typecheck` (`tsc --noEmit`), `bun run lint` (ESLint).

---

## 4. Deploy to Vercel

1. Push this folder to a Git repository (GitHub/GitLab/Bitbucket).
2. In Vercel: **Add New → Project**, import the repo. Framework preset:
   **Next.js** (auto-detected). Root directory: the folder containing `package.json`.
3. **Settings → Environment Variables**: add `DATABASE_URL`, `AUTH_SECRET`,
   `FAIRMONEY_ROOT_KEY` (and optionally `NEXT_PUBLIC_SMARTSUPP_KEY`) for
   Production, Preview and Development. `NEXT_PUBLIC_*` values are baked in at
   build time, so set them before the first build.
4. **Build:** `bun install` runs `postinstall` → `prisma generate`, then
   `next build`. No extra build command is required.
5. **Migrations are not run automatically.** Apply them once against the target
   database from your machine or from CI:
   ```bash
   DATABASE_URL="postgresql://…" bunx prisma migrate deploy
   ```
   (Or add `prisma migrate deploy && next build` as the Build Command.)
6. Because the app uses cookies for sessions and does DB work per request, pages
   are rendered dynamically (`export const dynamic = "force-dynamic"` in
   `src/app/page.tsx`) — nothing needs static prerendering.

### Database notes
- Point `DATABASE_URL` at the new Postgres (Neon, Supabase, RDS, Vercel Postgres…).
- If you use a **pooled/serverless** connection string, add a direct URL to
  `prisma/schema.prisma` and use it only for migrations:
  ```prisma
  datasource db {
    provider  = "postgresql"
    url       = env("DATABASE_URL")   // pooled, e.g. …?pgbouncer=true
    directUrl = env("DIRECT_URL")     // direct, unpooled
  }
  ```
  Then set `DIRECT_URL` too.
- **Starting from the existing database:** restore a dump of the current data
  into the new Postgres first, then mark the initial migration as already
  applied so Prisma does not try to recreate the tables:
  ```bash
  bunx prisma migrate resolve --applied 0_init
  ```
  **Starting empty:** just run `bunx prisma migrate deploy`.
- `src/lib/db.ts` calls `ensureIsolation()` on demand: it idempotently creates a
  `legacy` Organization and backfills records with no organization, so a
  restored/older dataset keeps working.

### First admin account
There is no seed script. Create the first admin through the built-in
provisioning page **`/provision`**: it takes the `FAIRMONEY_ROOT_KEY` plus the
admin's name, username, email and password, and creates an isolated workspace
with that user as admin.

---

## 5. Environment variables

| Name | Required | Scope | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | **Yes** | server | PostgreSQL connection string for Prisma |
| `AUTH_SECRET` | **Yes** | server | HS256 key that signs the 7-day session JWT stored in the httpOnly `payse_session` cookie. Must be long and random; changing it signs everyone out. |
| `FAIRMONEY_ROOT_KEY` | **Yes** | server | Root key checked by `/provision` before it creates a new admin workspace |
| `NEXT_PUBLIC_SMARTSUPP_KEY` | Optional | client (build-time) | Global Smartsupp live-chat key for the legacy workspace |
| `PORT` | Optional | server | Port for `next start` / `next dev` (default 3000) |
| `DIRECT_URL` | Optional | server | Unpooled connection URL, only if you add `directUrl` to the schema |

IQX-only and **not** needed after migration: `PREVIEW_DOMAIN`,
`SCREENSHOT_URL_SECRET`.

⚠️ **Security notes**
- `src/lib/auth.ts` and `src/app/actions.ts` contain development fallbacks
  (`payse-local-dev-secret-change-me`, `fairmoney-root-provision-key-change-me`).
  If `AUTH_SECRET` / `FAIRMONEY_ROOT_KEY` are missing at runtime the app still
  starts but uses those public defaults. Always set both in production. You may
  also delete the fallbacks to make the app fail loudly instead.
- Keep `.env` out of Git (already covered by `.gitignore`).

---

## 6. Authentication & authorization (for reference)

- **Sessions:** signed JWT (jose, HS256, 7 days) in an httpOnly, SameSite=Lax
  cookie; `secure` in production. `getSessionUserId()` verifies it per request.
- **Passwords:** `bcryptjs`, cost 12 (`src/app/actions.ts`).
- **Roles:** `User.isAdmin` plus a unique `adminCode`; every server action
  re-resolves the caller (`actor()` / `adminScope()`) and rejects any record
  outside the caller's `organizationId`.
- **Multi-tenancy:** every User, Transaction, DepositCode, WithdrawalPolicy and
  MoneyRequest belongs to one Organization; queries are scoped by
  `organizationId` and cross-workspace access throws/returns "outside your
  workspace".
- **Withdrawals:** `PENDING` transactions carry a one-time `approvalCode` that
  only workspace admins see; percentages are per-transaction and admin-controlled.
- Session cookie name is `payse_session` (kept from the app's history).

---

## 7. Verify the export

```bash
find . -type f -not -path './node_modules/*' | sort
bun install && bun run typecheck && bun run lint && bun run build
```

The archive contains 40+ source/config/asset files listed above and excludes
`node_modules`, `.next`, caches, `.git` and all secret values.

