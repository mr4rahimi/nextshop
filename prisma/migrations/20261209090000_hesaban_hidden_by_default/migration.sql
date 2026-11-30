-- حسابان وب فقط جایی روشن بماند که واقعاً استفاده می‌شود: حالت حسابداری «حسابان»،
-- یا (بی‌حسابداری داخلی) اتصال برقرار. بقیه خاموش تا نامش در یکپارچه‌سازی نیاید؛
-- از «یکپارچه‌سازی ← تنظیمات ← حسابداری بیرونی» دوباره روشن می‌شود.
UPDATE "IntegPlatform" p
SET "isActive" = false
WHERE p.code = 'hesaban'
  AND NOT EXISTS (SELECT 1 FROM "AccSettings" s WHERE s.mode = 'HESABAN')
  AND (
    EXISTS (SELECT 1 FROM "AccSettings" s WHERE s.mode = 'INTERNAL')
    OR NOT EXISTS (
      SELECT 1 FROM "IntegConnection" c
      WHERE c."platformCode" = 'hesaban' AND c.status IN ('CONNECTED', 'SYNCING')
    )
  );
