# IQX-specific items that must be replaced or removed for Vercel

Everything the app needs is already in this archive. The items below are the only
places where the code still knows it used to run inside IQX. Each one is either
already harmless in production or a one-line cleanup.

## 1. `.env` (removed from the archive) — must be replaced
On IQX the app had `.env` as a **symlink to `/run/iqx/env/<service>.env`**, written
by the platform on every deploy. It is excluded from the export.
➜ Create your own `.env` locally from `.env.example`, and set the same names as
real environment variables in Vercel. Required: `DATABASE_URL`, `AUTH_SECRET`,
`FAIRMONEY_ROOT_KEY` (optional: `NEXT_PUBLIC_SMARTSUPP_KEY`).

## 2. `PREVIEW_DOMAIN`, `IQX_PROJECT_ID` / `PROJECT_ID` (env, in `next.config.ts`)
Used only inside `allowedDevOrigins` so the IQX preview host could reach
`/_next` and HMR during `next dev`.
➜ No action needed for Vercel (dev-only option, ignored in production). You can
delete the whole `allowedDevOrigins` array, and `devIndicators: false` if you
prefer Next's own dev indicator.

## 3. `src/instrumentation-client.js` — IQX preview guard
An auto-managed IQX file that suppresses a React DevTools "cross-origin frame"
`SecurityError` thrown by the preview iframe. It does nothing on a real domain.
➜ Safe to delete; the app does not import it.

## 4. `SCREENSHOT_URL_SECRET` (env)
Injected by the IQX platform for its screenshot/QA tooling. **No application code
reads it** — verified by searching every source file.
➜ Do not recreate it on Vercel.

## 5. Database schema management
The IQX workspace had **no `prisma/migrations` folder**: the platform applied the
schema (db push style). This export adds a generated initial migration
`prisma/migrations/0_init/migration.sql` + `migration_lock.toml` so a fresh
database can be created with `bunx prisma migrate deploy`.
➜ If you restore the existing database, baseline it once with
`bunx prisma migrate resolve --applied 0_init` before running `migrate deploy`.

## 6. No deploy hooks of your own
There was no `entrypoint.sh`, Dockerfile or `vercel.json` — IQX owned container
startup. On Vercel nothing needs to run at boot, but **migrations do not run
automatically**; run `prisma migrate deploy` yourself (locally/CI) or add it to
the Build Command.

## 7. Preview URL assumptions
Nothing in the app hardcodes an IQX hostname any more: the logo is served from
`public/images/brand-logo.jpeg` via the relative path `/images/brand-logo.jpeg`
(`src/lib/brand.ts`). Metadata icons in `src/app/layout.tsx` are also relative.
➜ Set `NEXT_PUBLIC_SITE_URL`-style absolute URLs yourself only if you later add
Open Graph images that require absolute paths.

## 8. Lockfile and package name
`bun.lock` is the lockfile; there is no `package-lock.json` (the project is built
with **Bun**). `package.json` still has the template `"name": "web-ide-template"`.
➜ Vercel detects Bun automatically. If your team uses npm instead, run
`npm install` once to generate `package-lock.json` (delete `bun.lock`), or rename
the package. Neither affects behaviour.

## 9. Leftovers that are safe to delete
- `tmp-users.cjs`, `tmp-wd.cjs`, `tmp-seed-pct.cjs`, `tmp-swap-admin.cjs` —
  development scratch scripts that query the old database (no secrets inside).
- `public/IQX.svg` — 2.5 MB legacy asset, not referenced anywhere.
- `AGENTS.md` — Next.js agent rules file written by `next dev`; harmless, you can
  delete it.
- `cache/` and `*.tsbuildinfo` — excluded from the archive, regenerated locally.

## 10. Nothing else is platform-bound
No IQX SDK, no proprietary imports, no platform-only runtime. Dependencies are
standard: `next`, `react`, `@prisma/client`, `prisma`, `bcryptjs`, `jose`, `zod`,
`lucide-react`, `framer-motion`, `next-themes`, `tailwindcss` (+ PostCSS plugin),
TypeScript, ESLint.
