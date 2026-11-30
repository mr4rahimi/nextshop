import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { inCategoriesWhere } from "@/lib/extra-categories";
import { categorySubtreeIds } from "@/lib/category-tree";

export const runtime = "nodejs";

// GET /api/store/newest-products?categoryIds=id1,id2&perCategory=3
export async function GET(req: Request) {
  const url = new URL(req.url);
  const ids = url.searchParams.get("categoryIds")?.split(",").filter(Boolean) ?? [];
  const perCategory = Math.min(12, parseInt(url.searchParams.get("perCategory") ?? "3"));

  if (ids.length === 0) {
    return NextResponse.json([]);
  }

  const tree = await prisma.category.findMany({
    where: { isActive: true },
    select: { id: true, parentId: true },
  });

  const results = await Promise.all(
    ids.map(async (categoryId) => {
      const products = await prisma.product.findMany({
        where: { isActive: true, ...(await inCategoriesWhere(categorySubtreeIds(tree, categoryId))) },
        orderBy: { createdAt: "desc" },
        take: perCategory,
        include: {
          brand: { select: { title: true, slug: true } },
          category: { select: { id: true, title: true, slug: true } },
          images: { orderBy: { sortOrder: "asc" }, take: 1 },
        },
      });
      return products;
    })
  );

  // flat + serialize
  // مادر و فرزند اگر هر دو انتخاب شده باشند، یک محصول دو بار می‌آید
  const unique = [...new Map(results.flat().map(p => [p.id, p])).values()];
  const flat = unique.map(p => ({
    id: p.id,
    title: p.title,
    slug: p.slug,
    price: p.price,
    salePrice: p.salePrice,
    // تنوع (فاز ۴): «انتخاب» و «از X» روی کارت
    hasVariants: p.hasVariants,
    priceFrom: p.priceFrom,
    shortDescription: p.shortDescription,
    ratingAvg: p.ratingAvg,
    ratingCount: p.ratingCount,
    brand: p.brand,
    category: p.category,
    image: p.mainImage ?? p.images[0]?.url ?? null,
    stock: p.stock,
    trackStock: p.trackStock,
    lowStockThreshold: p.lowStockThreshold,
  }));

  return NextResponse.json(serialize(flat));
}
