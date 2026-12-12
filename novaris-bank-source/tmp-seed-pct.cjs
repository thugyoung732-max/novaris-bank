const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const ann = await p.user.findUnique({ where: { username: "ann" }, select: { id: true, organizationId: true } });
  if (!ann) throw new Error("no ann");
  const make = (tag) => p.transaction.create({
    data: {
      reference: `WDR-PCTEST-${tag}-${Date.now().toString(36)}`,
      kind: "WITHDRAWAL",
      status: "PENDING",
      amountCents: BigInt(150000),
      feeCents: BigInt(10000),
      withdrawalPercent: null,
      showWithdrawalPercent: true,
      senderId: ann.id,
      destination: `Cash App · $pctest-${tag}`,
      note: "Temporary percentage verification record",
      organizationId: ann.organizationId,
    },
    select: { id: true, reference: true },
  });
  const a = await make("a");
  const b = await make("b");
  console.log(JSON.stringify({ a, b }));
  await p.$disconnect();
})();
