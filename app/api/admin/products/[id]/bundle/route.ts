import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { BundleError, loadBundleAdmin, saveBundle, searchParts, type BundleInput } from "@/lib/bundles";
import { pushBundleMappings } from "@/lib/integration/core/inventory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — ست این محصول (docs/plans/bundles.md)؛ `?q=` جستجوی جزء */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = new URL(req.url).searchParams.get("q");
  if (q !== null) return NextResponse.json(serialize({ results: await searchParts(q, id) }));
  const data = await loadBundleAdmin(id);
  if (!data) return NextResponse.json({ error: "محصول پیدا نشد" }, { status: 404 });
  return NextResponse.json(serialize(data));
}

const big = (v: unknown): bigint => {
  const s = String(v ?? "").replace(/[^\d]/g, "");
  return s ? BigInt(s) : 0n;
};
const intOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Math.floor(Number(v)));

/** PUT — کلید ست، تنظیمات و فهرست اجزا */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const b = await req.json();
    const mode = ["PERCENT", "AMOUNT", "FIXED"].includes(b.priceMode) ? b.priceMode : "PERCENT";
    const input: BundleInput = {
      isBundle: b.isBundle === true,
      priceMode: mode,
      discountPercent: Number(b.discountPercent) || 0,
      discountAmount: big(b.discountAmount),
      fixedPrice: b.fixedPrice ? big(b.fixedPrice) : null,
      roundTo: Number(b.roundTo ?? 1000) || 0,
      stockCap: intOrNull(b.stockCap),
      reserve: Number(b.reserve) || 0,
      items: (Array.isArray(b.items) ? b.items : []).map((i: Record<string, unknown>) => ({
        productId: String(i.productId ?? ""),
        variantId: i.variantId ? String(i.variantId) : null,
        qty: Math.floor(Number(i.qty) || 0),
      })),
    };
    if (input.stockCap !== null && !Number.isFinite(input.stockCap)) throw new BundleError("سقف موجودی نامعتبر است");
    const { note } = await prisma.$transaction((tx) => saveBundle(tx, id, input), { timeout: 30_000 });
    // عدد تازه‌ی ست به نگاشت و بازارگاه‌ها
    await pushBundleMappings([], [id]).catch(() => {});
    const data = await loadBundleAdmin(id);
    return NextResponse.json(serialize({ ok: true, note, ...data }));
  } catch (e) {
    if (e instanceof BundleError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[bundle] ذخیره ناموفق:", e);
    return NextResponse.json({ error: "ذخیره‌ی ست ناموفق بود" }, { status: 500 });
  }
}
