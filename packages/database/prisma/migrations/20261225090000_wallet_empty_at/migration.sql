-- The wallet.empty webhook: when usage took the wallet to zero; cleared by a top-up.
ALTER TABLE "BillingAccount" ADD COLUMN "walletEmptyAt" TIMESTAMP(3);
