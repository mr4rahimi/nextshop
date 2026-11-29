-- اقساط سازمانی نسخه‌ی ۲ (docs/plans/org-installments.md بخش ۸) — افزایشی
ALTER TYPE "AccSource" ADD VALUE IF NOT EXISTS 'ORG_INSTALLMENT';

CREATE TYPE "AccOrgAdjustmentKind" AS ENUM ('RETURN', 'TRANSFER');

ALTER TABLE "AccInstallmentOrg"
  ADD COLUMN "monthsMin" INTEGER,
  ADD COLUMN "monthsMax" INTEGER,
  ADD COLUMN "letterRecipient" TEXT,
  ADD COLUMN "letterSubject" TEXT,
  ADD COLUMN "letterBody" TEXT;

ALTER TABLE "AccOrgInstallment" ADD COLUMN "origAmount" BIGINT;
ALTER TABLE "AccOrgSettlement" ADD COLUMN "expected" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "AccPosTicket" ADD COLUMN "orgRestored" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "AccSettings" ADD COLUMN "orgLetter" JSONB;

CREATE TABLE "AccOrgSettlementGap" (
  "id" TEXT NOT NULL,
  "settlementId" TEXT NOT NULL,
  "partyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "expected" BIGINT NOT NULL,
  "received" BIGINT NOT NULL,
  "reason" TEXT NOT NULL DEFAULT 'UNKNOWN',
  "note" TEXT,
  CONSTRAINT "AccOrgSettlementGap_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AccOrgSettlementGap_settlementId_idx" ON "AccOrgSettlementGap"("settlementId");
CREATE INDEX "AccOrgSettlementGap_partyId_idx" ON "AccOrgSettlementGap"("partyId");
ALTER TABLE "AccOrgSettlementGap" ADD CONSTRAINT "AccOrgSettlementGap_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "AccOrgSettlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AccOrgAdjustment" (
  "id" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "contractId" TEXT NOT NULL,
  "kind" "AccOrgAdjustmentKind" NOT NULL,
  "gross" BIGINT NOT NULL,
  "net" BIGINT NOT NULL,
  "cuts" JSONB NOT NULL,
  "voucherId" TEXT,
  "posTicketId" TEXT,
  "newContractId" TEXT,
  "reason" TEXT NOT NULL,
  "createdByName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  CONSTRAINT "AccOrgAdjustment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccOrgAdjustment_number_key" ON "AccOrgAdjustment"("number");
CREATE UNIQUE INDEX "AccOrgAdjustment_voucherId_key" ON "AccOrgAdjustment"("voucherId");
CREATE INDEX "AccOrgAdjustment_contractId_idx" ON "AccOrgAdjustment"("contractId");
CREATE INDEX "AccOrgAdjustment_posTicketId_idx" ON "AccOrgAdjustment"("posTicketId");
ALTER TABLE "AccOrgAdjustment" ADD CONSTRAINT "AccOrgAdjustment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "AccOrgContract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "AccOrgLetter" (
  "id" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "orgId" TEXT NOT NULL,
  "period" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "recipient" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "closing" TEXT NOT NULL,
  "rows" JSONB NOT NULL,
  "totalGross" BIGINT NOT NULL,
  "totalNet" BIGINT NOT NULL,
  "overdue" BIGINT NOT NULL DEFAULT 0,
  "people" INTEGER NOT NULL,
  "createdByName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "voidedAt" TIMESTAMP(3),
  CONSTRAINT "AccOrgLetter_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccOrgLetter_number_key" ON "AccOrgLetter"("number");
CREATE INDEX "AccOrgLetter_orgId_period_idx" ON "AccOrgLetter"("orgId", "period");
ALTER TABLE "AccOrgLetter" ADD CONSTRAINT "AccOrgLetter_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "AccInstallmentOrg"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
