import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

/**
 * دسته‌ی فرعی محصول (`ProductExtraCategory`) — docs/features/extra-categories.md
 *
 * محصول یک دسته‌ی اصلی دارد (`categoryId`: نوع قطعه، مسیر صفحه، نگاشت بازارگاه،
 * پورسانت) و هر تعداد دسته‌ی فرعی (مثلاً خودروهای سازگار). صفحه‌ی هر دسته هم
 * محصولات اصلی‌اش را نشان می‌دهد و هم محصولاتی که آن را فرعی گرفته‌اند.
 *
 * ⚠️ تا وقتی هیچ ردیفی نیست، کوئری‌ها دقیقاً همان شکل قبلی (`categoryId: { in }`)
 * را دارند تا سایت‌هایی که از این امکان استفاده نمی‌کنند هیچ تغییری نبینند.
 */

let cache: { at: number; value: boolean } | null = null;
const TTL = 60_000;

/** آیا این فروشگاه اصلاً دسته‌ی فرعی دارد؟ (۶۰ ثانیه در حافظه) */
export async function hasExtraCategories(): Promise<boolean> {
  if (cache && Date.now() - cache.at < TTL) return cache.value;
  const row = await prisma.productExtraCategory.findFirst({ select: { productId: true } });
  cache = { at: Date.now(), value: !!row };
  return cache.value;
}

/** بعد از ذخیره‌ی محصول — نتیجه‌ی تازه بدون انتظار ۶۰ ثانیه */
export function resetExtraCategoriesCache() {
  cache = null;
}

/**
 * شرط «محصول در این دسته‌ها» — اصلی یا فرعی. در `AND` بگذارید یا با spread،
 * چون ممکن است `OR` داشته باشد.
 */
export async function inCategoriesWhere(ids: string[]): Promise<Prisma.ProductWhereInput> {
  if (!(await hasExtraCategories())) return { categoryId: { in: ids } };
  return {
    OR: [
      { categoryId: { in: ids } },
      { extraCategories: { some: { categoryId: { in: ids } } } },
    ],
  };
}

/** شناسه‌های دسته‌های معتبر برای ذخیره — بی‌تکرار، بدون دسته‌ی اصلی */
export function cleanExtraIds(raw: unknown, primaryId?: string | null): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const v of raw) if (typeof v === "string" && v && v !== primaryId) out.add(v);
  return [...out];
}

/** جایگزینی کامل دسته‌های فرعی یک محصول داخل تراکنش */
export async function saveExtraCategories(tx: Prisma.TransactionClient, productId: string, ids: string[]) {
  await tx.productExtraCategory.deleteMany({ where: { productId } });
  if (ids.length) {
    const valid = await tx.category.findMany({ where: { id: { in: ids } }, select: { id: true } });
    await tx.productExtraCategory.createMany({
      data: valid.map((c) => ({ productId, categoryId: c.id })),
      skipDuplicates: true,
    });
  }
  resetExtraCategoriesCache();
}

type Cat = { id: string; parentId: string | null; title: string; slug: string; isActive: boolean; sortOrder: number };

function rootOf(byId: Map<string, Cat>, id: string): string {
  let cur = byId.get(id);
  const seen = new Set<string>();
  while (cur?.parentId && byId.has(cur.parentId) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parentId);
  }
  return cur?.id ?? id;
}

export type CrossLink = { id: string; title: string; slug: string; count: number };

/**
 * چیپ‌های «دسته‌بندی دیگر» صفحه‌ی یک دسته: برای محصولات این دسته، دسته‌های
 * اصلی و فرعی‌شان که در **شاخه‌ی دیگری** از درخت‌اند. در صفحه‌ی «پژو ۲۰۶»
 * می‌شود «شمع، وایر، کوئل…» و در صفحه‌ی «شمع» می‌شود «پژو ۲۰۶، پراید…».
 * بی‌دسته‌ی فرعی = آرایه‌ی خالی، بی هیچ کوئری اضافه.
 */
export async function crossLinks(categoryId: string, scope: Prisma.ProductWhereInput): Promise<CrossLink[]> {
  if (!(await hasExtraCategories())) return [];
  const [cats, primary, extra] = await Promise.all([
    prisma.category.findMany({ select: { id: true, parentId: true, title: true, slug: true, isActive: true, sortOrder: true } }),
    prisma.product.groupBy({ by: ["categoryId"], where: { isActive: true, ...scope }, _count: { _all: true } }),
    prisma.productExtraCategory.groupBy({ by: ["categoryId"], where: { product: { isActive: true, ...scope } }, _count: { _all: true } }),
  ]);
  const byId = new Map(cats.map((c) => [c.id, c]));
  const myRoot = rootOf(byId, categoryId);
  const count = new Map<string, number>();
  for (const r of primary) count.set(r.categoryId, (count.get(r.categoryId) ?? 0) + r._count._all);
  for (const r of extra) count.set(r.categoryId, (count.get(r.categoryId) ?? 0) + r._count._all);

  const out: (CrossLink & { sortOrder: number })[] = [];
  for (const [id, n] of count) {
    const c = byId.get(id);
    if (!c || !c.isActive || rootOf(byId, id) === myRoot) continue;
    out.push({ id, title: c.title, slug: c.slug, count: n, sortOrder: c.sortOrder });
  }
  out.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title, "fa"));
  return out.slice(0, 40).map((x) => ({ id: x.id, title: x.title, slug: x.slug, count: x.count }));
}

/**
 * دسته‌های فرعی محصول برای صفحه‌ی محصول، گروه‌شده با عنوان ریشه:
 * «خودرو: پژو ۲۰۶، تیبا». دسته‌ای که خودش ریشه است در گروه بی‌عنوان می‌آید.
 */
export async function extraCategoryGroups(productId: string) {
  const links = await prisma.productExtraCategory.findMany({
    where: { productId, category: { isActive: true } },
    select: { categoryId: true },
  });
  if (!links.length) return [];
  const cats = await prisma.category.findMany({ select: { id: true, parentId: true, title: true, slug: true, isActive: true, sortOrder: true } });
  const byId = new Map(cats.map((c) => [c.id, c]));
  const groups = new Map<string, { title: string; items: { title: string; slug: string; sortOrder: number }[] }>();
  for (const l of links) {
    const c = byId.get(l.categoryId);
    if (!c) continue;
    const root = rootOf(byId, c.id);
    const key = root === c.id ? "" : root;
    const g = groups.get(key) ?? { title: key ? byId.get(root)!.title : "", items: [] };
    g.items.push({ title: c.title, slug: c.slug, sortOrder: c.sortOrder });
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({
    title: g.title,
    items: g.items.sort((a, b) => a.sortOrder - b.sortOrder).map(({ title, slug }) => ({ title, slug })),
  }));
}
