import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { categorySubtreeIds } from "@/lib/category-tree";
import { inCategoriesWhere, crossLinks } from "@/lib/extra-categories";

/**
 * شناسه‌ی دسته و همه‌ی نوادگانش، برای فیلتر محصول با `categoryId: { in }`.
 * `activeOnly` برای ویترین است: زیردسته‌ی غیرفعال و زیرشاخه‌اش کنار می‌روند.
 */
export async function getCategorySubtreeIds(
  categoryId: string,
  opts: { activeOnly?: boolean } = {},
): Promise<string[]> {
  const rows = await prisma.category.findMany({
    where: opts.activeOnly ? { isActive: true } : undefined,
    select: { id: true, parentId: true },
  });
  return categorySubtreeIds(rows, categoryId);
}

// ── داده دسته‌بندی (مستقیم از Prisma، بدون HTTP به خود) ──
export async function getCategoryData(slug: string) {
  const category = await prisma.category.findUnique({
    where: { slug },
    include: {
      parent: { select: { title: true, slug: true } },
      children: {
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        select: { id: true, title: true, slug: true, imageUrl: true },
      },
    },
  });
  if (!category || !category.isActive) return null;

  const catIds = [category.id, ...category.children.map(c => c.id)];
  // اصلی یا فرعی — بی‌دسته‌ی فرعی همان `categoryId: { in }` قبلی (docs/features/extra-categories.md)
  const scope = await inCategoriesWhere(catIds);

  const [brands, priceAgg, conditionRows, attrGroups, landings, cross] = await Promise.all([
    prisma.brand.findMany({
      where: { isActive: true, products: { some: { isActive: true, ...scope } } },
      select: { id: true, title: true, slug: true, logoUrl: true },
      orderBy: { title: "asc" },
    }),
    prisma.product.aggregate({
      where: { isActive: true, ...scope },
      _min: { price: true }, _max: { price: true },
    }),
    // ⚠️ وضعیت‌هایی که **واقعاً در این دسته وجود دارند**. فروشگاهی که همه‌ی
    // کالایش نو است نباید فیلتر «نو / استوک» ببیند؛ فیلتری که همیشه یک
    // جواب دارد فقط شلوغی است.
    prisma.product.groupBy({
      by: ["condition"],
      where: { isActive: true, ...scope },
      _count: { _all: true },
    }),
    prisma.categoryAttributeGroup.findMany({
      where: { categoryId: category.id },
      include: {
        attributeGroup: {
          include: {
            attributes: {
              where: { isFilterable: true },
              orderBy: { sortOrder: "asc" },
              include: {
                values: {
                  orderBy: { sortOrder: "asc" },
                  where: { products: { some: { product: { isActive: true, ...scope } } } },
                },
              },
            },
          },
        },
      },
    }),

    prisma.landingPage.findMany({
      where: { categoryId: category.id, isActive: true },
      select: { slug: true, h1: true },
      orderBy: [{ sortOrder: "asc" }, { h1: "asc" }],
      take: 12,
    }),
    crossLinks(category.id, scope),
  ]);

  return serialize({
    id: category.id,
    title: category.title,
    slug: category.slug,
    description: category.description,
    descriptionTop: category.descriptionTop,
    faq: category.faq,
    imageUrl: category.imageUrl,
    seoTitle: category.seoTitle,
    seoDescription: category.seoDescription,
    parent: category.parent,
    children: category.children,
    brands,
    // تعداد محصول فعال دسته و زیردسته‌ها — دسته‌ی صفر noindex می‌شود (soft-404)
    productCount: conditionRows.reduce((n, r) => n + r._count._all, 0),
    // کمتر از دو وضعیت یعنی فیلتر بی‌معنی است — خالی برمی‌گردد
    conditions:
      conditionRows.length > 1
        ? conditionRows
            .map((r) => ({ value: r.condition, count: r._count._all }))
            .sort((a, b) => b.count - a.count)
        : [],
    priceRange: {
      min: priceAgg._min.price ?? 0,
      max: priceAgg._max.price ?? 100_000_000,
    },
    landings,
    /** چیپ‌های دسته‌بندی دیگر (نوع قطعه در صفحه‌ی خودرو و برعکس) */
    crossLinks: cross,
    attributeGroups: attrGroups.map(ag => ({
      id: ag.id,
      attributeGroup: {
        id: ag.attributeGroup.id,
        title: ag.attributeGroup.title,
        attributes: ag.attributeGroup.attributes.filter(a => a.values.length > 0),
      },
    })).filter(ag => ag.attributeGroup.attributes.length > 0),
  });
}
