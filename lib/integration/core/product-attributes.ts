/**
 * ویژگی‌های دسته‌ی بازارگاه از مشخصات محصول — docs/plans/item-specs.md فاز ۳ (بخش ۱۱).
 *
 * «استخر مقدار» هر محصول (نام ← مقدار):
 *   ۱) مشخصه‌های عمومی قالب حسابداری مدلِ محصول (`AccModelSpec`؛ INTERNAL هرگز)،
 *   ۲) جدول مشخصات سایت (`ProductSpecValue`)، ۳) ویژگی‌های فیلتر (`ProductAttribute`)،
 *   ۴) محورهای تنوع (رنگ: «آبی، مشکی»)، ۵) «برند».
 * هر ویژگی بازارگاه: نگاشت دستی (`attrMap`)، وگرنه نام یکسان یا هم‌معنی (`ALIASES`).
 */

import { prisma } from "@/lib/prisma";
import { displayValue } from "@/lib/accounting/inventory/specs";
import type { DraftAttribute, PlatformAttribute } from "@/lib/integration/types";

export const normAttr = (s: string) =>
  s
    .replace(/[أإ]/g, "ا")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[‌‏‎]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ ی /g, "ی ")
    .trim()
    .toLowerCase();

/** نام‌های هم‌معنی — اولین نامِ موجود در استخر برنده است */
const ALIASES: string[][] = [
  ["جنس", "جنس پارچه", "جنس محصول", "متریال", "جنس بدنه"],
  ["نحوه نگهداری و شستشو", "نحوهی نگهداری و شستشو", "راهنمای شستشو", "شستشو", "نحوه نگهداری"],
  ["موارد استفاده", "کاربرد"],
  ["مناسب برای", "جنسیت", "کاربرد"],
  ["برند", "مارک"],
  ["رنگ", "رنگ بندی", "رنگبندی"],
  ["سایز", "اندازه"],
  ["کشور سازنده", "ساخت کشور", "کشور تولید کننده"],
  ["طرح", "طرح پارچه", "نقش"],
];

/** سقف مقدار — نامعلوم در مستندات باسلام؛ محتاطانه */
const MAX_SINGLE = 250;
const MAX_MULTI = 1000;

export async function productValuePool(productId: string): Promise<Map<string, { value: string; from: string }>> {
  const pool = new Map<string, { value: string; from: string }>();
  const put = (name: string, value: string | null | undefined, from: string) => {
    const k = name.trim();
    const v = (value ?? "").trim();
    if (k && v && !pool.has(k)) pool.set(k, { value: v, from });
  };
  const [model, product] = await Promise.all([
    prisma.accItemModel.findFirst({ where: { productId }, select: { specValues: { include: { field: true } } } }),
    prisma.product.findUnique({
      where: { id: productId },
      select: {
        brand: { select: { title: true } },
        specs: { select: { value: true, specItem: { select: { title: true } } } },
        attributes: { select: { attribute: { select: { title: true } }, value: { select: { value: true } } } },
        variantAxes: { orderBy: { sortOrder: "asc" }, select: { attributeId: true } },
        variants: { where: { isActive: true }, select: { options: { select: { attributeId: true, attributeValueId: true } } } },
      },
    }),
  ]);
  for (const v of model?.specValues ?? []) if (v.field.visibility !== "INTERNAL") put(v.field.name, displayValue(v.field, v.value), "مشخصات کالا");
  for (const s of product?.specs ?? []) put(s.specItem.title, s.value, "جدول مشخصات");
  for (const a of product?.attributes ?? []) put(a.attribute.title, a.value.value, "ویژگی فیلتر");
  if (product?.variants.length) {
    const axisIds = product.variantAxes.map((a) => a.attributeId);
    const [attrs, values] = await Promise.all([
      prisma.attribute.findMany({ where: { id: { in: axisIds } }, select: { id: true, title: true } }),
      prisma.attributeValue.findMany({ where: { id: { in: product.variants.flatMap((v) => v.options.map((o) => o.attributeValueId)) } }, select: { id: true, value: true, sortOrder: true } }),
    ]);
    const valueOf = new Map(values.map((v) => [v.id, v]));
    for (const a of attrs) {
      const vs = [...new Set(product.variants.flatMap((v) => v.options.filter((o) => o.attributeId === a.id).map((o) => o.attributeValueId)))]
        .map((id) => valueOf.get(id))
        .filter((x): x is NonNullable<typeof x> => !!x)
        .sort((x, y) => x.sortOrder - y.sortOrder)
        .map((x) => x.value);
      put(a.title, vs.join("، "), "تنوع‌ها");
    }
  }
  put("برند", product?.brand?.title, "برند محصول");
  return pool;
}

/** نام استخر برای یک ویژگی بازارگاه: نگاشت دستی ← نام یکسان ← هم‌معنی‌ها */
export function sourceFor(title: string, names: string[], attrMap: Record<string, string>): { key: string | null; manual: boolean } {
  const t = normAttr(title);
  const manual = attrMap[t];
  if (manual === "-") return { key: null, manual: true };
  if (manual) return { key: manual, manual: true };
  const byNorm = new Map(names.map((n) => [normAttr(n), n]));
  if (byNorm.has(t)) return { key: byNorm.get(t)!, manual: false };
  for (const group of ALIASES) {
    if (!group.some((g) => normAttr(g) === t)) continue;
    for (const g of group) if (byNorm.has(normAttr(g))) return { key: byNorm.get(normAttr(g))!, manual: false };
  }
  return { key: null, manual: false };
}

export interface ResolvedAttr {
  id: number;
  title: string;
  required: boolean;
  selectable: boolean;
  source: string | null;
  from: string | null;
  manual: boolean;
  value: string | null;
}

export function resolveAttributes(attrs: PlatformAttribute[], pool: Map<string, { value: string; from: string }>, attrMap: Record<string, string>) {
  const names = [...pool.keys()];
  const detail: ResolvedAttr[] = attrs.map((a) => {
    const { key, manual } = sourceFor(a.title, names, attrMap);
    const hit = key ? pool.get(key) : undefined;
    const max = a.multiline ? MAX_MULTI : MAX_SINGLE;
    const value = hit && !a.selectable ? (hit.value.length > max ? hit.value.slice(0, max - 1) + "…" : hit.value) : null;
    return { id: a.id, title: a.title, required: a.required, selectable: a.selectable, source: key, from: hit?.from ?? null, manual, value };
  });
  const attributes: DraftAttribute[] = detail.filter((d) => d.value).map((d) => ({ id: d.id, title: d.title, value: d.value! }));
  const missingRequired = detail.filter((d) => d.required && !d.value).map((d) => d.title);
  return { attributes, missingRequired, detail };
}

/** همه‌ی نام‌هایی که می‌توانند منبع باشند — گزینه‌های نگاشت دستی در صفحه */
export async function poolNames(): Promise<string[]> {
  const [fields, items, attrs] = await Promise.all([
    prisma.accSpecField.findMany({ where: { visibility: { not: "INTERNAL" } }, select: { name: true } }),
    prisma.specItem.findMany({ select: { title: true }, distinct: ["title"], take: 500 }),
    prisma.attribute.findMany({ select: { title: true }, take: 500 }),
  ]);
  return [...new Set(["برند", ...fields.map((f) => f.name), ...items.map((i) => i.title.trim()), ...attrs.map((a) => a.title.trim())])].filter(Boolean).sort((a, b) => a.localeCompare(b, "fa"));
}
