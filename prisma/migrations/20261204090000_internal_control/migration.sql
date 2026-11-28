-- AlterTable
ALTER TABLE "AccSettings" ADD COLUMN "approveManualVouchers" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "approveVoids" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "posDiscountCapBp" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "posClearingDays" INTEGER NOT NULL DEFAULT 2;

-- AlterTable
ALTER TABLE "AccPosTicket" ADD COLUMN "discountApprovedByName" TEXT;

-- AlterTable
ALTER TABLE "AccVoucher" ADD COLUMN "approvedByName" TEXT;

-- CreateTable
CREATE TABLE "AccApproval" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT,
    "title" TEXT NOT NULL,
    "amount" BIGINT NOT NULL DEFAULT 0,
    "payload" JSONB,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT,
    "requestedByName" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "resultId" TEXT,

    CONSTRAINT "AccApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccPosApprover" (
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccPosApprover_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccApproval_number_key" ON "AccApproval"("number");
CREATE INDEX "AccApproval_status_requestedAt_idx" ON "AccApproval"("status", "requestedAt");
CREATE INDEX "AccApproval_kind_targetId_idx" ON "AccApproval"("kind", "targetId");
