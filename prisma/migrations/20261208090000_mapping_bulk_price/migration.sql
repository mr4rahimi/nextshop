-- CreateTable
CREATE TABLE "IntegPriceRun" (
    "id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "roundTo" INTEGER,
    "scope" JSONB NOT NULL,
    "count" INTEGER NOT NULL,
    "byName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revertedAt" TIMESTAMP(3),
    "revertedBy" TEXT,

    CONSTRAINT "IntegPriceRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegPriceRunItem" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "mappingId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "fromPrice" DOUBLE PRECISION NOT NULL,
    "toPrice" DOUBLE PRECISION NOT NULL,
    "fromSource" "IntegPurchasePriceSource" NOT NULL,
    "pushedAt" TIMESTAMP(3),
    "pushNote" TEXT,
    "pushFailed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "IntegPriceRunItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IntegPriceRun_createdAt_idx" ON "IntegPriceRun"("createdAt");

-- CreateIndex
CREATE INDEX "IntegPriceRunItem_runId_idx" ON "IntegPriceRunItem"("runId");

-- CreateIndex
CREATE INDEX "IntegPriceRunItem_mappingId_idx" ON "IntegPriceRunItem"("mappingId");

-- AddForeignKey
ALTER TABLE "IntegPriceRunItem" ADD CONSTRAINT "IntegPriceRunItem_runId_fkey" FOREIGN KEY ("runId") REFERENCES "IntegPriceRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
