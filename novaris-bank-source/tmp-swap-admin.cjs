const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  // Swap inside one transaction: promote benice first, then demote ann, so the
  // workspace always has an administrator and a failure can never leave it empty.
  await p.$transaction(async (tx) => {
    await tx.user.update({ where: { username: "benice" }, data: { isAdmin: true } });
    await tx.user.update({ where: { username: "ann" }, data: { isAdmin: false } });
  });
  const users = await p.user.findMany({
    select: { username: true, isAdmin: true, adminCode: true },
    orderBy: { createdAt: "asc" },
  });
  console.log(JSON.stringify({ users: users.map(u => ({ ...u, adminCode: u.adminCode ? "SET" : null })) }, null, 1));
  await p.$disconnect();
})();
