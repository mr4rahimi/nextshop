-- AlterTable
ALTER TABLE "AccChequeBook" ADD COLUMN "title" TEXT,
ADD COLUMN "receivedAt" DATE,
ADD COLUMN "note" TEXT,
ADD COLUMN "createdByName" TEXT;

-- CreateTable
CREATE TABLE "AccChequeLeaf" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "serialNo" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "byName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccChequeLeaf_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccChequeLeaf_bookId_serialNo_key" ON "AccChequeLeaf"("bookId", "serialNo");

-- AddForeignKey
ALTER TABLE "AccChequeLeaf" ADD CONSTRAINT "AccChequeLeaf_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "AccChequeBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;
