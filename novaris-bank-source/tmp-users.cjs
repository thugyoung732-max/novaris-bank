const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const users = await p.user.findMany({
    select: { id: true, username: true, email: true, isAdmin: true, adminCode: true, managedById: true, organizationId: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  console.log(JSON.stringify(users.map(u => ({ ...u, adminCode: u.adminCode ? "SET" : null })), null, 1));
  await p.$disconnect();
})();
