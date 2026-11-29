-- CreateTable
CREATE TABLE "AccRenumberRun" (
    "id" TEXT NOT NULL,
    "yearId" TEXT NOT NULL,
    "keptUntil" DATE,
    "startFrom" INTEGER NOT NULL,
    "changed" INTEGER NOT NULL,
    "map" JSONB NOT NULL,
    "byName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccRenumberRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccRenumberRun_yearId_createdAt_idx" ON "AccRenumberRun"("yearId", "createdAt");
