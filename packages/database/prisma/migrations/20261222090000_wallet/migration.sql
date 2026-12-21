-- The prepaid wallet: money added through Razorpay, usage and plan fees taken out.
ALTER TABLE "BillingAccount" ADD COLUMN "balanceInr" DECIMAL(14,4) NOT NULL DEFAULT 0,
ADD COLUMN "walletStartedAt" TIMESTAMP(3),
ADD COLUMN "nextPlan" TEXT,
ADD COLUMN "details" JSONB,
ADD COLUMN "lowBalanceSentAt" TIMESTAMP(3),
ADD COLUMN "renewalNoticeFor" TIMESTAMP(3);

ALTER TABLE "UsageEvent" ADD COLUMN "walletEntryId" TEXT;
CREATE INDEX "UsageEvent_organizationId_walletEntryId_occurredAt_idx" ON "UsageEvent"("organizationId", "walletEntryId", "occurredAt");

ALTER TABLE "ConversationMessage" ADD COLUMN "ownKey" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PlatformSettings" ADD COLUMN "tax" JSONB;

CREATE TABLE "WalletEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountInr" DECIMAL(14,4) NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WalletEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WalletEntry_organizationId_createdAt_id_idx" ON "WalletEntry"("organizationId", "createdAt", "id");
ALTER TABLE "WalletEntry" ADD CONSTRAINT "WalletEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "WalletTopUp" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "amountPaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL DEFAULT 0,
    "sgstPaise" INTEGER NOT NULL DEFAULT 0,
    "igstPaise" INTEGER NOT NULL DEFAULT 0,
    "totalPaise" INTEGER NOT NULL,
    "supplier" JSONB,
    "customer" JSONB,
    "orderId" TEXT,
    "paymentId" TEXT,
    "receiptNumber" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    CONSTRAINT "WalletTopUp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WalletTopUp_orderId_key" ON "WalletTopUp"("orderId");
CREATE UNIQUE INDEX "WalletTopUp_paymentId_key" ON "WalletTopUp"("paymentId");
CREATE UNIQUE INDEX "WalletTopUp_receiptNumber_key" ON "WalletTopUp"("receiptNumber");
CREATE INDEX "WalletTopUp_organizationId_createdAt_idx" ON "WalletTopUp"("organizationId", "createdAt");
CREATE INDEX "WalletTopUp_status_createdAt_idx" ON "WalletTopUp"("status", "createdAt");
