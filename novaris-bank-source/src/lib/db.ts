import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prismaWalletV2?: PrismaClient };
export const db = globalForPrisma.prismaWalletV2 ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prismaWalletV2 = db;

export const LEGACY_ORG_SLUG = "legacy";

// Retry a short-lived database operation a few times with backoff. The first
// query on a cold container can race the database connection (DNS + TCP +
// auth), which otherwise surfaces as a one-off 500 on boot. This makes the
// isolation backfill idempotent and self-healing without masking real errors.
async function withRetry<T>(fn: () => Promise<T>, retries = 9, baseDelayMs = 300): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    }
  }
  throw lastError;
}

// Idempotently ensure every record belongs to exactly one isolated organization
// (workspace). On the first run after the isolation migration, every pre-existing
// row is backfilled into a single "legacy" workspace so existing users,
// transactions, deposit codes, and settings keep working exactly as before.
export async function ensureIsolation() {
  return withRetry(async () => {
    const legacy = await db.organization.upsert({
      where: { slug: LEGACY_ORG_SLUG },
      update: { name: "NOVARIS BANK" },
      create: { slug: LEGACY_ORG_SLUG, name: "NOVARIS BANK" },
    });
    await Promise.all([
      db.user.updateMany({ where: { organizationId: null }, data: { organizationId: legacy.id } }),
      db.transaction.updateMany({ where: { organizationId: null }, data: { organizationId: legacy.id } }),
      db.depositCode.updateMany({ where: { organizationId: null }, data: { organizationId: legacy.id } }),
      db.withdrawalPolicy.updateMany({ where: { organizationId: null }, data: { organizationId: legacy.id } }),
    ]);
    return legacy;
  });
}


