import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { previewPricesForMappings } from "@/lib/integration/core/price-preview";
import { getPriceJumpPercent, isPriceJump, repriceMappings } from "@/lib/integration/core/pricing";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * مغایرت قیمت — docs/integrations/price-sync.md
 *
 * GET  ← هر نگاشتی که قیمت قانونش با قیمت فعلی سایت یا بازارگاه فرق دارد،
 *        به‌علاوه‌ی نگاشت‌هایی که قیمت خرید ندارند (قانون رویشان اجرا نمی‌شود)
 * POST { mappingIds } ← یکسان‌سازی؛ کاربر تأیید کرده، پس نگهبان جهش خاموش است
 */
export async function GET() {
  const [mappings, jumpPercent, platforms] = await Promise.all([
    prisma.integMapping.findMany({
      where:  { isActive: true },
      select: {
        id: true, purchasePrice: true, syncPriceEnabled: true, lastPriceSyncAt: true,
        links: { where: { isActive: true }, select: { platformCode: true, externalId: true, externalTitle: true } },
      },
    }),
    getPriceJumpPercent(),
    prisma.integPlatform.findMany({ select: { code: true, name: true } }),
  ]);
  const nameOf = Object.fromEntries(platforms.map((p) => [p.code, p.name]));

  const shopIds = mappings.flatMap((m) => m.links.filter((l) => l.platformCode === "shop").map((l) => l.externalId));
  const products = shopIds.length
    ? await prisma.product.findMany({ where: { id: { in: shopIds } }, select: { id: true, title: true, price: true } })
    : [];
  const productMap = new Map(products.map((p) => [p.id, p]));
  const titleOf = (m: (typeof mappings)[number]) => {
    const shop = m.links.find((l) => l.platformCode === "shop");
    return (shop && productMap.get(shop.externalId)?.title) ?? m.links.find((l) => l.externalTitle)?.externalTitle ?? "—";
  };

  const priced = mappings.filter((m) => m.purchasePrice != null && m.syncPriceEnabled);
  const previews = await previewPricesForMappings(priced.map((m) => m.id));

  const rows = [];
  for (const m of priced) {
    const p = previews.get(m.id);
    if (!p) continue;
    const cells = p.platforms
      .filter((x) => x.price != null)
      .map((x) => ({
        platformCode: x.platformCode,
        target:       x.price!,
        current:      x.current,
        jump:         isPriceJump(x.current, x.price!, jumpPercent),
        ruleName:     x.ruleName,
      }));
    const off = cells.filter((c) => c.current !== c.target);
    const reasons = p.platforms.filter((x) => x.reason).map((x) => `${nameOf[x.platformCode] ?? x.platformCode}: ${x.reason}`);
    if (!off.length && !reasons.length) continue;
    rows.push({
      mappingId:     m.id,
      title:         titleOf(m),
      purchasePrice: m.purchasePrice,
      lastSyncAt:    m.lastPriceSyncAt?.toISOString() ?? null,
      cells,
      jump:          off.some((c) => c.jump),
      reasons,
    });
  }
  rows.sort((a, b) => Number(b.jump) - Number(a.jump));

  const noPurchase = mappings
    .filter((m) => m.purchasePrice == null)
    .map((m) => {
      const shop = m.links.find((l) => l.platformCode === "shop");
      const prod = shop ? productMap.get(shop.externalId) : null;
      return { mappingId: m.id, title: titleOf(m), shopPrice: prod ? Number(prod.price) : null, platforms: m.links.map((l) => l.platformCode) };
    });

  const syncOff = mappings.filter((m) => m.purchasePrice != null && !m.syncPriceEnabled).length;

  return NextResponse.json({ rows, noPurchase, syncOff, total: priced.length, jumpPercent, platformNames: nameOf });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({})) as { mappingIds?: string[] };
  if (!Array.isArray(body.mappingIds) || !body.mappingIds.length) {
    return NextResponse.json({ error: "محصولی انتخاب نشده" }, { status: 400 });
  }
  const r = await repriceMappings(body.mappingIds.slice(0, 2000), { guard: false, reason: "یکسان‌سازی از مغایرت قیمت" });
  return NextResponse.json({ reprice: r });
}

/** PATCH { priceJumpPercent } ← حد جهشی که ارسال خودکار را نگه می‌دارد (۰ = خاموش) */
export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => ({})) as { priceJumpPercent?: number };
  const v = Number(body.priceJumpPercent);
  if (!Number.isInteger(v) || v < 0 || v > 1000) {
    return NextResponse.json({ error: "عددی بین ۰ تا ۱۰۰۰ وارد کنید" }, { status: 400 });
  }
  await prisma.integSettings.upsert({
    where:  { id: "singleton" },
    update: { priceJumpPercent: v },
    create: { id: "singleton", priceJumpPercent: v },
  });
  return NextResponse.json({ priceJumpPercent: v });
}
