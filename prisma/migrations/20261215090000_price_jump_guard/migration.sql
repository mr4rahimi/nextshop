-- نگه‌داشتن ارسال خودکار قیمت با جهش بزرگ — docs/integrations/price-sync.md
ALTER TABLE "IntegSettings" ADD COLUMN "priceJumpPercent" INTEGER NOT NULL DEFAULT 30;
