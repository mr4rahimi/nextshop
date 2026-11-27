import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAdapter } from "@/lib/integration/core/adapter-registry";
import { decryptCredentials } from "@/lib/integration/core/crypto";
import { getCreateSettings } from "@/lib/integration/core/variant-links";
import { normAttr, poolNames, productValuePool, resolveAttributes, sourceFor } from "@/lib/integration/core/product-attributes";
import type { PlatformAttribute } from "@/lib/integration/types";

export const dynamic = "force-dynamic";

// ویژگی‌های هر دسته کم عوض می‌شود — یک ساعت در حافظه
const cache = new Map<string, { at: number; items: PlatformAttribute[] }>();
const TTL = 60 * 60_000;

/**
 * GET ?platform=basalam[&productId=] — ویژگی‌های دسته‌های نگاشت‌شده (یکی به ازای هر عنوان) با منبع
 * پیشنهادی هر کدام؛ با `productId` پیش‌نمایش مقدارهای همان محصول. docs/plans/item-specs.md بخش ۱۱
 */
export async function GET(req: NextRequest) {
  const platform = req.nextUrl.searchParams.get("platform") ?? "basalam";
  const productId = req.nextUrl.searchParams.get("productId");
  const adapter = getAdapter(platform);
  if (!adapter?.categoryAttributes) return NextResponse.json({ ok: false, error: "این بازارگاه ویژگی دسته ندارد" });
  const connection = await prisma.integConnection.findFirst({ where: { platformCode: platform } });
  if (!connection) return NextResponse.json({ ok: false, error: "اول اتصال این بازارگاه را بسازید" });
  const settings = await getCreateSettings(platform);
  const credentials = decryptCredentials(connection.credentials);
  const load = async (catId: number) => {
    const key = `${platform}:${catId}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.items;
    const items = await adapter.categoryAttributes!(credentials, catId);
    cache.set(key, { at: Date.now(), items });
    return items;
  };

  try {
    if (productId) {
      const p = await prisma.product.findUnique({ where: { id: productId }, select: { categoryId: true, title: true } });
      const catId = p ? settings.categoryMap[p.categoryId] : undefined;
      if (!p || !catId) return NextResponse.json({ ok: false, error: "دسته‌ی این محصول به بازارگاه نگاشت نشده" });
      const r = resolveAttributes(await load(catId), await productValuePool(productId), settings.attrMap);
      return NextResponse.json({ ok: true, product: p.title, detail: r.detail, missingRequired: r.missingRequired });
    }
    const catIds = [...new Set(Object.values(settings.categoryMap))];
    const byTitle = new Map<string, { title: string; required: boolean; selectable: boolean; categories: number }>();
    for (const c of catIds) {
      for (const a of await load(c)) {
        const k = normAttr(a.title);
        const cur = byTitle.get(k) ?? { title: a.title, required: false, selectable: a.selectable, categories: 0 };
        cur.required ||= a.required;
        cur.categories++;
        byTitle.set(k, cur);
      }
    }
    const names = await poolNames();
    const attributes = [...byTitle].map(([key, a]) => {
      const auto = sourceFor(a.title, names, {});
      return { key, ...a, auto: auto.key, mapped: settings.attrMap[key] ?? null };
    }).sort((x, y) => Number(y.required) - Number(x.required) || y.categories - x.categories);
    return NextResponse.json({ ok: true, attributes, names, categories: catIds.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "دریافت ویژگی‌ها ناموفق بود" });
  }
}
