import { NextResponse } from "next/server";
import { inCategoriesWhere, hasExtraCategories } from "@/lib/extra-categories";
import { getCategorySubtreeIds } from "@/lib/category-data";
import { categoryOptions } from "@/lib/category-tree";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { stockRows } from "@/lib/accounting/inventory/query";
import { itemCards, itemSearchWhere } from "@/lib/accounting/inventory/items";
import { listGroups } from "@/lib/accounting/inventory/catalog";
import { ensureDefaultWarehouse } from "@/lib/accounting/inventory/docs";
import { itemLinks } from "@/lib/accounting/inventory/to-product";
import { rangeFrom } from "@/lib/accounting/api";
import { displayValue } from "@/lib/accounting/inventory/specs";

/** دسته‌هایی که دسته‌ی فرعی محصولی‌اند، با مسیر کامل — خالی یعنی فیلتر دیده نمی‌شود */
async function siteCategoryOptions() {
  if (!(await hasExtraCategories())) return [];
  const [cats, used] = await Promise.all([
    prisma.category.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, title: true, parentId: true } }),
    prisma.productExtraCategory.groupBy({ by: ["categoryId"], _count: { _all: true } }),
  ]);
  const n = new Map(used.map((u) => [u.categoryId, u._count._all]));
  return categoryOptions(cats).filter((c) => n.has(c.id)).map((c) => ({ id: c.id, label: c.label, n: n.get(c.id)! }));
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?q&filter=all|instock|negative|low|noproduct|inactive&warehouseId&groupId&from&to&take — موجودی کالاها
 * (`AccItem`، docs/plans/inventory-items.md). «همه» یعنی کالاهای فعال.
 * from/to = تاریخ تعریف کالا (روز تهران)؛ با آن ترتیب «تازه‌ترین اول» (webhesab-parity.md بخش ۱۲).
 * بها و ارزش فقط با ACC_COST_VIEW.
 * &spec=<مشخصه>[&specValue=] — ستون و فیلتر مشخصه‌ی مدل (docs/plans/item-specs.md بخش ۹).
 */
export async function GET(req: Request) {
  const guard = await requirePermission(["ACC_VIEW", "ACC_INVENTORY"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const url = new URL(req.url);
  const filter = url.searchParams.get("filter") ?? "instock";
  const warehouseId = url.searchParams.get("warehouseId");
  const take = Math.min(Number(url.searchParams.get("take")) || 100, 1000);
  const { from, to } = rangeFrom(url);
  const withCost = can(guard.access, "ACC_COST_VIEW");

  await prisma.$transaction((tx) => ensureDefaultWarehouse(tx));
  const warehouses = await prisma.accWarehouse.findMany({ orderBy: [{ isDefault: "desc" }, { code: "asc" }] });

  const where: Prisma.AccItemWhereInput = { ...(await itemSearchWhere(url.searchParams.get("q"))), isActive: filter !== "inactive" };
  if (filter === "instock" || filter === "negative") {
    const ids = (
      await prisma.accStock.findMany({
        where: { ...(warehouseId ? { warehouseId } : {}), qty: filter === "negative" ? { lt: 0 } : { not: 0 } },
        select: { productId: true },
        distinct: ["productId"],
      })
    ).map((s) => s.productId);
    where.AND = [{ id: { in: ids } }];
    delete where.isActive;
  }
  const groupId = url.searchParams.get("groupId");
  if (groupId) {
    // گروه و همه‌ی زیرگروه‌هایش
    const groups = await listGroups();
    const ids = new Set([groupId]);
    for (let added = true; added; ) {
      added = false;
      for (const g of groups) {
        if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) {
          ids.add(g.id);
          added = true;
        }
      }
    }
    where.groupId = { in: [...ids] };
  }
  if (from || to) {
    // روز تهران ← لحظه: نیمه‌شب تهران = ۰۰:۰۰ UTC همان روز منهای ۳:۳۰
    const at = (d: Date) => new Date(d.getTime() - 3.5 * 3_600_000);
    where.createdAt = { ...(from ? { gte: at(from) } : {}), ...(to ? { lt: at(new Date(to.getTime() + 86_400_000)) } : {}) };
  }
  // مشخصه‌ی مدل: فقط کالاهای مدل‌هایی که این مقدار را دارند
  const specFieldId = url.searchParams.get("spec");
  const specValue = url.searchParams.get("specValue");
  if (specFieldId && specValue) {
    const models = await prisma.accModelSpec.findMany({ where: { fieldId: specFieldId, value: specValue }, select: { modelId: true } });
    where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), { modelId: { in: models.map((m) => m.modelId) } }];
  }
  // دسته‌ی فرعی سایت (خودرو…) — کالای خود محصول و تنوع‌هایش (docs/features/extra-categories.md)
  const siteCat = url.searchParams.get("siteCat");
  if (siteCat) {
    const prods = await prisma.product.findMany({
      where: await inCategoriesWhere(await getCategorySubtreeIds(siteCat)),
      select: { id: true, variants: { select: { accItemId: true } } },
    });
    const itemIds = prods.flatMap((p) => [p.id, ...p.variants.map((v) => v.accItemId).filter((x): x is string => !!x)]);
    where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), { id: { in: itemIds } }];
  }
  if (filter === "noproduct") {
    // نه محصول هم‌شناسه، نه تنوعی که به کالا وصل باشد (فاز ۵)
    const bare = await prisma.$queryRaw<{ id: string }[]>`SELECT i.id FROM "AccItem" i WHERE NOT EXISTS (SELECT 1 FROM "Product" p WHERE p.id = i.id)
      AND NOT EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."accItemId" = i.id)`;
    where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), { id: { in: bare.map((r) => r.id) } }];
  }

  const found = await prisma.accItem.findMany({
    where,
    orderBy: from || to ? [{ createdAt: "desc" }, { code: "asc" }] : { title: "asc" },
    take: filter === "low" ? Math.max(1000, take) : take,
    select: { id: true, createdAt: true },
  });
  const ids = found.map((i) => i.id);
  const created = new Map(found.map((i) => [i.id, i.createdAt]));
  const [cards, rows, links, flags] = await Promise.all([
    itemCards(ids),
    stockRows(ids, withCost),
    itemLinks(ids),
    prisma.accItem.findMany({ where: { id: { in: ids }, sellOnline: false }, select: { id: true } }),
  ]);
  const offline = new Set(flags.map((f) => f.id));
  // ستون مشخصه + فهرست مقدارهای آن برای فیلتر
  const specFields = await prisma.accSpecField.findMany({ where: { values: { some: {} } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, type: true, unit: true, options: true } });
  const specField = specFieldId ? specFields.find((f) => f.id === specFieldId) : undefined;
  const specOf = new Map<string, string>();
  let specValues: { value: string; label: string; n: number }[] = [];
  if (specField) {
    const modelIds = (await prisma.accItem.findMany({ where: { id: { in: ids }, modelId: { not: null } }, select: { id: true, modelId: true } }));
    const vals = await prisma.accModelSpec.findMany({ where: { fieldId: specField.id, modelId: { in: [...new Set(modelIds.map((m) => m.modelId!))] } }, select: { modelId: true, value: true } });
    const groups = await prisma.accModelSpec.groupBy({ by: ["value"], where: { fieldId: specField.id }, _count: { _all: true } });
    const partyName = specField.type === "PARTY"
      ? new Map((await prisma.accParty.findMany({ where: { id: { in: [...new Set([...vals.map((v) => v.value), ...groups.map((g) => g.value)])] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]))
      : new Map<string, string>();
    const show = (v: string) => displayValue(specField, v, (id) => partyName.get(id));
    const byModel = new Map(vals.map((v) => [v.modelId, show(v.value)]));
    for (const m of modelIds) if (byModel.has(m.modelId!)) specOf.set(m.id, byModel.get(m.modelId!)!);
    specValues = groups.map((g) => ({ value: g.value, label: show(g.value), n: g._count._all })).sort((a, b) => b.n - a.n).slice(0, 200);
  }
  let items = ids.map((id) => {
    const c = cards.get(id)!;
    return {
      id,
      title: c.title,
      sku: c.code,
      code: c.code,
      image: c.image,
      hasProduct: c.hasProduct || links.has(id),
      /** محصول/تنوع سایت — `variant` خالی یعنی کالای خود محصول */
      link: links.get(id) ?? null,
      sellOnline: !offline.has(id),
      isActive: c.isActive,
      createdAt: created.get(id)!,
      siteStock: c.siteStock,
      lowStockThreshold: c.lowStockThreshold,
      spec: specOf.get(id) ?? null,
      ...rows.get(id)!,
    };
  });
  if (filter === "low") items = items.filter((i) => i.qty <= i.lowStockThreshold).slice(0, take);

  const totals = withCost
    ? await prisma.accProductCost.aggregate({ _sum: { totalValue: true } })
    : null;
  const [negative, kinds] = await Promise.all([
    prisma.accStock.findMany({ where: { qty: { lt: 0 } }, select: { productId: true }, distinct: ["productId"] }),
    prisma.accStock.findMany({ where: { qty: { not: 0 } }, select: { productId: true }, distinct: ["productId"] }),
  ]);

  return NextResponse.json(
    serialize({
      items,
      warehouses,
      summary: { value: totals?._sum.totalValue ?? null, products: kinds.length, negative: negative.length },
      more: filter !== "low" && found.length === take,
      specFields: specFields.map((f) => ({ id: f.id, name: f.name })),
      specValues,
      siteCats: await siteCategoryOptions(),
      can: { cost: withCost, manage: can(guard.access, "ACC_INVENTORY") },
    }),
  );
}
