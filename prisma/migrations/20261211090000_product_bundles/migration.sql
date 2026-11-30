-- CreateEnum
CREATE TYPE "BundlePriceMode" AS ENUM ('PERCENT', 'AMOUNT', 'FIXED');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "isBundle" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "bundleSnapshot" JSONB;

-- AlterTable
ALTER TABLE "IntegOrder" ADD COLUMN     "bundleSnapshot" JSONB;

-- AlterTable
ALTER TABLE "AccInvoiceLine" ADD COLUMN     "bundleTitle" TEXT;

-- CreateTable
CREATE TABLE "ProductBundle" (
    "productId" TEXT NOT NULL,
    "priceMode" "BundlePriceMode" NOT NULL DEFAULT 'PERCENT',
    "discountBp" INTEGER NOT NULL DEFAULT 0,
    "discountAmount" BIGINT NOT NULL DEFAULT 0,
    "fixedPrice" BIGINT,
    "roundTo" INTEGER NOT NULL DEFAULT 1000,
    "stockCap" INTEGER,
    "reserve" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductBundle_pkey" PRIMARY KEY ("productId")
);

-- CreateTable
CREATE TABLE "ProductBundleItem" (
    "id" TEXT NOT NULL,
    "bundleId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductBundleItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductBundleItem_bundleId_idx" ON "ProductBundleItem"("bundleId");

-- CreateIndex
CREATE INDEX "ProductBundleItem_productId_idx" ON "ProductBundleItem"("productId");

-- CreateIndex
CREATE INDEX "ProductBundleItem_variantId_idx" ON "ProductBundleItem"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductBundleItem_bundleId_productId_variantId_key" ON "ProductBundleItem"("bundleId", "productId", "variantId");

-- AddForeignKey
ALTER TABLE "ProductBundle" ADD CONSTRAINT "ProductBundle_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBundleItem" ADD CONSTRAINT "ProductBundleItem_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBundleItem" ADD CONSTRAINT "ProductBundleItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBundleItem" ADD CONSTRAINT "ProductBundleItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ── محصول ترکیبی (ست) — docs/plans/bundles.md ──
--
-- موجودی و قیمت ست را فقط این تریگرها می‌نویسند: هر UPDATE روی ردیف ست (از هر مسیری)
-- در BEFORE دوباره از اجزا حساب می‌شود، و تغییر جزء ست‌های شاملش را «لمس» می‌کند.

-- اجزای یک ست: کمترین موجودی قابل‌ساخت، جمع قیمت مؤثر، ردیابی، تعداد جزء
CREATE OR REPLACE FUNCTION shop_bundle_calc(bid text, reserve int)
RETURNS TABLE(b_stock int, b_sum bigint, b_tracked boolean, b_count int)
LANGUAGE sql STABLE AS $$
  SELECT
    COALESCE(MIN(
      CASE WHEN NOT c.ok THEN 0
           ELSE GREATEST(c.stk - reserve, 0) / GREATEST(c.qty, 1) END
    ), 0)::int,
    COALESCE(SUM(c.eff * c.qty), 0)::bigint,
    COALESCE(BOOL_OR(c.tracked), false),
    COUNT(*)::int
  FROM (
    SELECT
      i.qty,
      (p."isActive" AND NOT p."isBundle" AND (i."variantId" IS NULL OR (v.id IS NOT NULL AND v."isActive"))) AS ok,
      CASE WHEN i."variantId" IS NOT NULL THEN COALESCE(v.stock, 0) ELSE p.stock END AS stk,
      (p."trackStock" OR i."variantId" IS NOT NULL) AS tracked,
      CASE
        WHEN v.id IS NOT NULL AND v.price IS NOT NULL THEN
          CASE WHEN v."salePrice" > 0 THEN v."salePrice" ELSE v.price END
        ELSE
          CASE WHEN p."salePrice" > 0 THEN p."salePrice" ELSE p.price END
      END AS eff
    FROM "ProductBundleItem" i
    JOIN "Product" p ON p.id = i."productId"
    LEFT JOIN "ProductVariant" v ON v.id = i."variantId"
    WHERE i."bundleId" = bid
  ) c
$$;

CREATE OR REPLACE FUNCTION shop_bundle_before() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  s RECORD;
  c RECORD;
  bundle bigint;
  r bigint;
BEGIN
  IF NOT NEW."isBundle" THEN RETURN NEW; END IF;
  SELECT * INTO s FROM "ProductBundle" WHERE "productId" = NEW.id;
  SELECT * INTO c FROM shop_bundle_calc(NEW.id, COALESCE(s.reserve, 0));
  NEW."hasVariants" := false;
  NEW."priceFrom" := NULL;
  IF c.b_count = 0 THEN
    NEW.stock := 0;
    RETURN NEW;
  END IF;

  NEW.stock := GREATEST(CASE WHEN s."stockCap" IS NOT NULL THEN LEAST(c.b_stock, s."stockCap") ELSE c.b_stock END, 0);
  NEW."trackStock" := c.b_tracked;

  bundle := CASE COALESCE(s."priceMode", 'PERCENT')
    WHEN 'PERCENT' THEN c.b_sum * (10000 - LEAST(GREATEST(COALESCE(s."discountBp", 0), 0), 10000)) / 10000
    WHEN 'AMOUNT'  THEN c.b_sum - COALESCE(s."discountAmount", 0)
    ELSE COALESCE(s."fixedPrice", c.b_sum)
  END;
  r := COALESCE(s."roundTo", 0);
  IF COALESCE(s."priceMode", 'PERCENT') = 'PERCENT' AND r > 0 AND bundle < c.b_sum THEN
    bundle := (bundle / r) * r;
  END IF;
  bundle := GREATEST(bundle, 0);

  NEW.price := c.b_sum;
  NEW."salePrice" := CASE WHEN bundle < c.b_sum THEN bundle ELSE NULL END;
  RETURN NEW;
END $$;

CREATE TRIGGER shop_bundle_before_ins_upd BEFORE INSERT OR UPDATE ON "Product"
  FOR EACH ROW EXECUTE FUNCTION shop_bundle_before();

-- لمس ست‌های شامل یک محصول — تریگر BEFORE بالا دوباره حساب می‌کند
CREATE OR REPLACE FUNCTION shop_bundle_touch(pid text) RETURNS void
LANGUAGE sql AS $$
  UPDATE "Product" SET "isBundle" = "isBundle"
   WHERE "isBundle" AND id IN (SELECT "bundleId" FROM "ProductBundleItem" WHERE "productId" = pid)
$$;

CREATE OR REPLACE FUNCTION shop_bundle_from_product() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM shop_bundle_touch(NEW.id);
  RETURN NULL;
END $$;

CREATE TRIGGER shop_bundle_from_product_upd AFTER UPDATE OF stock, price, "salePrice", "isActive", "trackStock" ON "Product"
  FOR EACH ROW
  WHEN (NOT NEW."isBundle" AND (
    OLD.stock IS DISTINCT FROM NEW.stock OR OLD.price IS DISTINCT FROM NEW.price OR
    OLD."salePrice" IS DISTINCT FROM NEW."salePrice" OR OLD."isActive" IS DISTINCT FROM NEW."isActive" OR
    OLD."trackStock" IS DISTINCT FROM NEW."trackStock"))
  EXECUTE FUNCTION shop_bundle_from_product();

CREATE OR REPLACE FUNCTION shop_bundle_from_variant() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM shop_bundle_touch(NEW."productId");
  RETURN NULL;
END $$;

CREATE TRIGGER shop_bundle_from_variant_upd AFTER UPDATE OF stock, price, "salePrice", "isActive" ON "ProductVariant"
  FOR EACH ROW
  WHEN (OLD.stock IS DISTINCT FROM NEW.stock OR OLD.price IS DISTINCT FROM NEW.price OR
        OLD."salePrice" IS DISTINCT FROM NEW."salePrice" OR OLD."isActive" IS DISTINCT FROM NEW."isActive")
  EXECUTE FUNCTION shop_bundle_from_variant();

-- تغییر ترکیب یا تنظیمات ← خود ست
CREATE OR REPLACE FUNCTION shop_bundle_self() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE bid text;
BEGIN
  IF TG_TABLE_NAME = 'ProductBundle' THEN
    bid := COALESCE(NEW."productId", OLD."productId");
  ELSE
    bid := COALESCE(NEW."bundleId", OLD."bundleId");
  END IF;
  UPDATE "Product" SET "isBundle" = "isBundle" WHERE id = bid AND "isBundle";
  RETURN NULL;
END $$;

CREATE TRIGGER shop_bundle_items_chg AFTER INSERT OR UPDATE OR DELETE ON "ProductBundleItem"
  FOR EACH ROW EXECUTE FUNCTION shop_bundle_self();
CREATE TRIGGER shop_bundle_settings_chg AFTER INSERT OR UPDATE ON "ProductBundle"
  FOR EACH ROW EXECUTE FUNCTION shop_bundle_self();

-- ست کالای حسابداری ندارد (تصمیم ۳)
CREATE OR REPLACE FUNCTION acc_ensure_item(pid text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  p RECORD;
  c text;
  b text;
  tries int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM "AccItem" WHERE id = pid) THEN RETURN; END IF;
  SELECT id, title, sku, gtin13, "isBundle" INTO p FROM "Product" WHERE id = pid;
  IF NOT FOUND OR p."isBundle" THEN RETURN; END IF;
  c := acc_norm_code(p.sku);
  LOOP
    IF c IS NULL OR EXISTS (SELECT 1 FROM "AccItem" WHERE code = c) THEN c := acc_next_item_code(); END IF;
    BEGIN
      INSERT INTO "AccItem" (id, code, title, "updatedAt") VALUES (p.id, c, p.title, CURRENT_TIMESTAMP)
        ON CONFLICT (id) DO NOTHING;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      tries := tries + 1;
      IF tries > 5 THEN RAISE; END IF;
      c := NULL;
    END;
  END LOOP;
  b := acc_norm_code(p.gtin13);
  IF b IS NOT NULL THEN
    INSERT INTO "AccItemBarcode" (barcode, "itemId") VALUES (b, p.id) ON CONFLICT DO NOTHING;
  END IF;
END $$;
