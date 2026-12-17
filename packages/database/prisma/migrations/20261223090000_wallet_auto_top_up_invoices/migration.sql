-- Automatic top-ups through a Razorpay mandate, and the monthly GST invoice for what was used.
ALTER TABLE "BillingAccount" ADD COLUMN "autoTopUp" JSONB,
ADD COLUMN "invoicedUntil" TIMESTAMP(3);

ALTER TABLE "WalletTopUp" ADD COLUMN "automatic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "autoSetup" JSONB;

CREATE TABLE "WalletInvoice" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "month" TIMESTAMP(3) NOT NULL,
    "supplier" JSONB NOT NULL,
    "customer" JSONB NOT NULL,
    "taxablePaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "vouchers" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WalletInvoice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WalletInvoice_number_key" ON "WalletInvoice"("number");
CREATE INDEX "WalletInvoice_organizationId_month_idx" ON "WalletInvoice"("organizationId", "month");
