ALTER TABLE "User"
ADD COLUMN "withdrawalFeeName" TEXT;

ALTER TABLE "WithdrawalPolicy"
ADD COLUMN "feeName" TEXT NOT NULL DEFAULT 'Authorization Code Fee';