import { prisma } from "@/lib/prisma";
import { decrementMappingStockForOrder, pushBundleMappings } from "@/lib/integration/core/inventory";
import { emitAccEventSafe } from "@/lib/accounting/events";
import { deductVariantStock } from "@/lib/variants";
import { bundleIds, componentMoves, partsOf } from "@/lib/bundles";

// کسر موجودی سایت + موجودی نگاشت برای اقلام یک سفارش.
// باید فقط «یک بار» و در گذار سفارش به وضعیت پرداخت‌شده صدا زده شود.
//
// همین لحظه «خروج کالا» است و فاکتور فروش حسابداری داخلی همین‌جا صادر می‌شود
// (docs/plans/accounting.md بخش ۵ و تله‌ی ۴). کاردکس فاکتور `Product.stock` را
// دوباره کم نمی‌کند — کسر همین تابع کافی است (تله‌ی ۱۵).
//
// ردیف ست (docs/plans/bundles.md) به اجزایش باز می‌شود: موجودی هر جزء کم و نگاشتش
// ارسال می‌شود؛ موجودی خود ست را تریگر می‌سازد و نگاشت ست جدا ارسال می‌شود.
export async function deductStockForOrderItems(
  items: { productId: string; qty: number; variantId?: string | null }[],
  orderId: string,
): Promise<void> {
  await emitAccEventSafe({
    type: "SALE_ISSUED",
    aggregate: { type: "Order", id: orderId },
    dedupeKey: `order:${orderId}:sale`,
    payload: { orderId },
  });

  const bundles = await bundleIds(prisma, items.filter((i) => !i.variantId).map((i) => i.productId));
  const lines: { productId: string; qty: number; variantId?: string | null }[] = [];
  if (bundles.size) {
    const snaps = new Map(
      (await prisma.orderItem.findMany({ where: { orderId, productId: { in: [...bundles] } }, select: { productId: true, bundleSnapshot: true } })).map((r) => [r.productId, r.bundleSnapshot]),
    );
    for (const i of items) {
      if (!bundles.has(i.productId)) {
        lines.push(i);
        continue;
      }
      for (const m of componentMoves(await partsOf(prisma, i.productId, snaps.get(i.productId)), i.qty)) lines.push(m);
    }
  } else {
    lines.push(...items);
  }

  // ردیف تنوع: موجودی تنوع کم و جمع محصول بازسازی می‌شود (docs/plans/inventory-items.md فاز ۴)
  const variantLines = lines.filter((i): i is { productId: string; qty: number; variantId: string } => !!i.variantId);
  if (variantLines.length) await deductVariantStock(prisma, variantLines);

  // ترتیبی: ست با دو جزء یکسان یا جزء مشترک با ردیف تکی نباید هم‌زمان بخواند و بنویسد
  for (const item of lines.filter((i) => !i.variantId)) {
    await prisma.product.updateMany({
      where: { id: item.productId, trackStock: true, stock: { gt: 0 } },
      data:  { stock: { decrement: item.qty } },
    });
  }

  // Integration Hub: کسر موجودی نگاشت + push به همه پلتفرم‌ها (به‌جز مبدأ و حسابداری)
  await Promise.all(
    lines.filter((i) => !i.variantId).map((item) =>
      decrementMappingStockForOrder("shop", item.productId, item.qty).catch(() => {}),
    ),
  ).catch(() => {});

  // ست‌های این سفارش و ست‌های دیگری که جزء مشترک دارند — عدد تازه‌ی تریگر به بازارگاه‌ها
  await pushBundleMappings(lines.map((l) => l.productId), [...bundles]).catch(() => {});
}
