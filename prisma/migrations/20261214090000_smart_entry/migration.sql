-- ثبت هوشمند حسابداری (افزایشی) — docs/plans/smart-entry.md
ALTER TABLE "AccSettings" ADD COLUMN "smartEntry" JSONB;

CREATE TABLE "AccSmartDoc" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "kind" TEXT,
    "kindHint" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "title" TEXT NOT NULL,
    "note" TEXT,
    "fileHash" TEXT,
    "pages" JSONB,
    "sourceText" TEXT,
    "extracted" JSONB,
    "draft" JSONB,
    "partyId" TEXT,
    "docRef" TEXT,
    "docDate" DATE,
    "total" BIGINT,
    "aiModel" TEXT,
    "aiCostUsd" DOUBLE PRECISION,
    "aiMs" INTEGER,
    "error" TEXT,
    "readAt" TIMESTAMP(3),
    "resultType" TEXT,
    "resultId" TEXT,
    "submittedById" TEXT,
    "submittedByName" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedByName" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectNote" TEXT,
    "log" JSONB,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccSmartDoc_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccSmartDoc_number_key" ON "AccSmartDoc"("number");
CREATE INDEX "AccSmartDoc_status_createdAt_idx" ON "AccSmartDoc"("status", "createdAt");
CREATE INDEX "AccSmartDoc_fileHash_idx" ON "AccSmartDoc"("fileHash");
CREATE INDEX "AccSmartDoc_partyId_docRef_idx" ON "AccSmartDoc"("partyId", "docRef");

CREATE TABLE "AccSupplierItemMap" (
    "id" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "factor" INTEGER NOT NULL DEFAULT 1,
    "lastPrice" BIGINT,
    "hits" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccSupplierItemMap_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccSupplierItemMap_partyId_key_key" ON "AccSupplierItemMap"("partyId", "key");
CREATE INDEX "AccSupplierItemMap_itemId_idx" ON "AccSupplierItemMap"("itemId");
ALTER TABLE "AccSupplierItemMap" ADD CONSTRAINT "AccSupplierItemMap_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "AccParty"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccSupplierItemMap" ADD CONSTRAINT "AccSupplierItemMap_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "AccItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
