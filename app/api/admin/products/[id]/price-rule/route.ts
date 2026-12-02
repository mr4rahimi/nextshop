import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { previewPricesForMappings } from "@/lib/integration/core/price-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — قیمت سایتِ این محصول را «قوانین قیمت» یکپارچه‌سازی می‌سازد؟
 * (نگاشت فعال + سینک قیمت روشن + قیمت خرید) — docs/integrations/price-sync.md
 * فرم محصول هشدار می‌دهد که قیمت دستی با ارسال بعدی بازنویسی می‌شود.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const link = await prisma.integMappingLink.findFirst({
    where:  { platformCode: "shop", externalId: id, isActive: true, mapping: { isActive: true, syncPriceEnabled: true, purchasePrice: { not: null } } },
    select: { mappingId: true },
  });
  if (!link) return NextResponse.json({ managed: false });
  const preview = (await previewPricesForMappings([link.mappingId])).get(link.mappingId);
  const shop = preview?.platforms.find((p) => p.platformCode === "shop");
  if (!shop?.price) return NextResponse.json({ managed: false });
  return NextResponse.json({ managed: true, target: shop.price, ruleName: shop.ruleName, purchasePrice: preview!.purchasePrice });
}
