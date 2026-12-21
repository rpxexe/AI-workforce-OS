-- Paid marketplace listings: the price paid at install and the monthly renewal state.
ALTER TABLE "MarketplaceInstall" ADD COLUMN "priceInr" DECIMAL(14,4),
ADD COLUMN "billing" TEXT,
ADD COLUMN "paidUntil" TIMESTAMP(3),
ADD COLUMN "lapsedAt" TIMESTAMP(3),
ADD COLUMN "pausedForPayment" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "MarketplaceInstall_paidUntil_idx" ON "MarketplaceInstall"("paidUntil");
