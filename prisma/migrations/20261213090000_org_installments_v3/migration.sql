-- اقساط سازمانی نسخه‌ی ۳ (افزایشی) — docs/plans/org-installments.md بخش ۹
ALTER TABLE "AccOrgContract" ADD COLUMN "planPending" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AccOrgContract" ADD COLUMN "editedAt" TIMESTAMP(3);
ALTER TABLE "AccOrgContract" ADD COLUMN "editLog" TEXT;
