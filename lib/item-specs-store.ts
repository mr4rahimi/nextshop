/**
 * مرز سایت با قالب مشخصات حسابداری — docs/plans/item-specs.md بخش ۲.
 *
 * ردیف‌های «مدیریت‌شده» را فقط `publishModelSpecs` می‌نویسد؛ فرم محصول آن‌ها را قفل نشان
 * می‌دهد و ذخیره‌ی فرم (مشخصات فنی، ویژگی‌ها) دستشان نمی‌زند.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Db = Prisma.TransactionClient | typeof prisma;

export interface ManagedRows {
  /** گروه‌های مشخصات مدیریت‌شده (همه‌ی قالب‌ها) */
  specGroupIds: string[];
  /** ویژگی‌های فیلتری که قالب مدلِ همین محصول می‌نویسد */
  attributeIds: string[];
  /** مدل حسابداری محصول — لینک «ویرایش در شناسنامه» */
  modelId: string | null;
  template: string | null;
}

export async function managedRows(productId: string, db: Db = prisma): Promise<ManagedRows> {
  const [groups, model] = await Promise.all([
    db.specGroup.findMany({ where: { accTemplateId: { not: null } }, select: { id: true } }),
    db.accItemModel.findFirst({
      where: { productId },
      select: { id: true, template: { select: { name: true, fields: { select: { field: { select: { visibility: true, storeAttributeId: true } } } } } } },
    }),
  ]);
  return {
    specGroupIds: groups.map((g) => g.id),
    attributeIds: (model?.template?.fields ?? [])
      .filter((f) => f.field.visibility === "FILTER" && f.field.storeAttributeId)
      .map((f) => f.field.storeAttributeId!),
    modelId: model?.id ?? null,
    template: model?.template?.name ?? null,
  };
}
