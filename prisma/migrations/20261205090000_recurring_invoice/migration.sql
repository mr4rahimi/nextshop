-- CreateEnum
CREATE TYPE "AccRecurUnit" AS ENUM ('DAY', 'MONTH');

-- CreateTable
CREATE TABLE "AccInvoiceTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AccInvoiceType" NOT NULL,
    "partyId" TEXT,
    "body" JSONB NOT NULL,
    "total" BIGINT NOT NULL DEFAULT 0,
    "lineCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccInvoiceTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccRecurringInvoice" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "everyN" INTEGER NOT NULL DEFAULT 1,
    "unit" "AccRecurUnit" NOT NULL DEFAULT 'MONTH',
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "nextDate" DATE,
    "lastDate" DATE,
    "dueDays" INTEGER,
    "issue" BOOLEAN NOT NULL DEFAULT true,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "lastRunAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccRecurringInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccRecurringParty" (
    "recurringId" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "factor" INTEGER NOT NULL DEFAULT 1,
    "seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AccRecurringParty_pkey" PRIMARY KEY ("recurringId","partyId")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccInvoiceTemplate_type_name_key" ON "AccInvoiceTemplate"("type", "name");
CREATE INDEX "AccRecurringInvoice_isActive_nextDate_idx" ON "AccRecurringInvoice"("isActive", "nextDate");
CREATE INDEX "AccRecurringParty_partyId_idx" ON "AccRecurringParty"("partyId");

-- AddForeignKey
ALTER TABLE "AccInvoiceTemplate" ADD CONSTRAINT "AccInvoiceTemplate_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "AccParty"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AccRecurringInvoice" ADD CONSTRAINT "AccRecurringInvoice_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "AccInvoiceTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AccRecurringParty" ADD CONSTRAINT "AccRecurringParty_recurringId_fkey" FOREIGN KEY ("recurringId") REFERENCES "AccRecurringInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccRecurringParty" ADD CONSTRAINT "AccRecurringParty_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "AccParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
