-- دسته‌ی فرعی محصول — docs/features/extra-categories.md
CREATE TABLE "ProductExtraCategory" (
    "productId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    CONSTRAINT "ProductExtraCategory_pkey" PRIMARY KEY ("productId","categoryId")
);
CREATE INDEX "ProductExtraCategory_categoryId_idx" ON "ProductExtraCategory"("categoryId");
ALTER TABLE "ProductExtraCategory" ADD CONSTRAINT "ProductExtraCategory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductExtraCategory" ADD CONSTRAINT "ProductExtraCategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;
