-- AlterEnum
ALTER TYPE "AccSource" ADD VALUE 'VAT';
ALTER TYPE "AccSource" ADD VALUE 'YEAR_END';

-- AlterTable
ALTER TABLE "AccFiscalYear" ADD COLUMN "yearEndMarks" JSONB;

-- CreateTable
CREATE TABLE "AccVatPeriod" (
    "id" TEXT NOT NULL,
    "jy" INTEGER NOT NULL,
    "season" INTEGER NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "vatSales" BIGINT NOT NULL,
    "vatPurchase" BIGINT NOT NULL,
    "net" BIGINT NOT NULL,
    "voucherId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SETTLED',
    "voidReason" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccVatPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccVatPayment" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "date" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "treasuryId" TEXT NOT NULL,
    "periodId" TEXT,
    "voucherId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "note" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccVatPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccVatPeriod_voucherId_key" ON "AccVatPeriod"("voucherId");
CREATE INDEX "AccVatPeriod_jy_season_idx" ON "AccVatPeriod"("jy", "season");
CREATE INDEX "AccVatPeriod_status_toDate_idx" ON "AccVatPeriod"("status", "toDate");
CREATE UNIQUE INDEX "AccVatPayment_number_key" ON "AccVatPayment"("number");
CREATE UNIQUE INDEX "AccVatPayment_voucherId_key" ON "AccVatPayment"("voucherId");
CREATE INDEX "AccVatPayment_status_date_idx" ON "AccVatPayment"("status", "date");
