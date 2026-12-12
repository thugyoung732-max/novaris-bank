const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const txs = await p.transaction.findMany({
    where: { kind: "WITHDRAWAL" },
    select: { id: true, reference: true, status: true, amountCents: true, withdrawalPercent: true, showWithdrawalPercent: true, note: true, createdAt: true, updatedAt: true },
    orderBy: { createdAt: "asc" },
  });
  console.log(JSON.stringify(txs.map(t => ({ ...t, amountCents: String(t.amountCents) })), null, 1));
  await p.$disconnect();
})();
