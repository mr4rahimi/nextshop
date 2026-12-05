-- ثبت هوشمند از ربات بله (افزایشی)
ALTER TABLE "AccSmartDoc" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'PANEL';
ALTER TABLE "AccSmartDoc" ADD COLUMN "senderChatId" TEXT;
ALTER TABLE "AccSmartDoc" ADD COLUMN "senderPhone" TEXT;
ALTER TABLE "AccSmartDoc" ADD COLUMN "senderName" TEXT;
ALTER TABLE "AccSmartDoc" ADD COLUMN "mediaGroup" TEXT;
ALTER TABLE "AccSmartDoc" ADD COLUMN "needsPages" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "AccSmartDoc_senderChatId_createdAt_idx" ON "AccSmartDoc"("senderChatId", "createdAt");
CREATE INDEX "AccSmartDoc_mediaGroup_idx" ON "AccSmartDoc"("mediaGroup");
