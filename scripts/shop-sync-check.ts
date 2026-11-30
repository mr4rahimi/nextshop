/**
 * آزمون یکسان‌سازی موجودی سایت (lib/accounting/inventory/shop-sync.ts) در تراکنش برگشت‌خورده.
 * npx tsx scripts/shop-sync-check.ts
 */
import "../lib/load-env";
import { prisma } from "../lib/prisma";
import { applyShopStockSync, shopStockPreview } from "../lib/accounting/inventory/shop-sync";

class Rollback extends Error {}
let fail = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✓" : "✗"} ${m}`);
  if (!c) fail++;
};

async function main() {
  await prisma
    .$transaction(
      async (tx) => {
        await tx.accSettings.upsert({ where: { id: "singleton" }, update: { mode: "INTERNAL" }, create: { id: "singleton", mode: "INTERNAL" } });
        // رویدادهای باز قبلی محیط آزمون را کنار بگذار
        await tx.accEvent.updateMany({ where: { status: { in: ["PENDING", "BLOCKED", "FAILED"] } }, data: { status: "SKIPPED" } });
        let wh = await tx.accWarehouse.findFirst({ where: { sellable: true } });
        if (!wh) wh = await tx.accWarehouse.create({ data: { code: 9901, name: "آزمون", sellable: true } });
        const off = await tx.accWarehouse.create({ data: { code: 9902, name: "غیرفروش", sellable: false } });
        const cat = await tx.category.findFirst();
        const mk = (slug: string, stock: number) =>
          tx.product.create({ data: { title: `آزمون ${slug}`, slug: `ssc-${slug}-${Date.now()}`, price: 1000n, stock, trackStock: true, ...(cat ? { categoryId: cat.id } : {}) } as never });
        const a = await mk("a", 55); // کاردکس ۵ → ۵
        const b = await mk("b", 200); // بی‌گردش → ۰
        const c = await mk("c", 3); // کاردکس ۵ + ۷ در انبار غیرفروش → ۵
        const d = await mk("d", 10); // کاردکس ۱۰ برابر
        const e = await mk("e", 8); // کاردکس ۱۰ و سفارش بی‌فاکتور ۲ → ۸ (برابر)
        for (const p of [a, b, c, d, e]) await tx.accItem.upsert({ where: { id: p.id }, update: {}, create: { id: p.id, code: `SSC${p.id.slice(-8)}`, title: p.title } });
        const mv = async (pid: string, w: string, qty: number) => {
          await tx.accStockMove.create({ data: { productId: pid, warehouseId: w, date: new Date(), type: "PURCHASE", qty, unitCost: 1n, totalCost: BigInt(qty), sourceType: "Test", sourceId: "t", createdByName: "آزمون" } as never });
          await tx.accStock.upsert({ where: { productId_warehouseId: { productId: pid, warehouseId: w } }, update: { qty: { increment: qty } }, create: { productId: pid, warehouseId: w, qty } });
        };
        await mv(a.id, wh.id, 5);
        await mv(c.id, wh.id, 5);
        await mv(c.id, off.id, 7);
        await mv(d.id, wh.id, 10);
        await mv(e.id, wh.id, 10);
        const user = await tx.user.findFirst();
        const order = await tx.order.create({ data: { userId: user!.id, status: "PAID", orderNumber: `SSC${Date.now()}` } as never });
        await tx.orderItem.create({ data: { orderId: order.id, productId: e.id, qty: 2, titleSnapshot: "آزمون" } as never });
        await tx.accEvent.create({ data: { type: "SALE_ISSUED", aggregateType: "Order", aggregateId: order.id, dedupeKey: `ssc:${order.id}` } });
        // نگاشت a برای بازارگاه
        const map = await tx.integMapping.create({ data: { stock: 55, links: { create: [{ platformCode: "shop", externalId: a.id }] } } as never });

        const pv = await shopStockPreview(tx);
        const row = (id: string) => pv.rows.find((r) => r.productId === id);
        ok(row(a.id)?.target === 5 && row(a.id)?.site === 55, "a: ۵۵ ← ۵");
        ok(row(b.id)?.target === 0 && row(b.id)?.noMoves === true, "b: بی‌گردش ← ۰");
        ok(row(c.id)?.target === 5, "c: انبار غیرفروش حساب نمی‌شود");
        ok(!row(d.id), "d: برابر، در فهرست نیست");
        ok(!row(e.id), "e: سفارش بی‌فاکتور کم شد، برابر");
        ok(pv.pendingOrders >= 1 && pv.blockers.length === 0, "سفارش باز مانع نیست");

        // اجرای انتخابی: b را برنمی‌داریم
        const keys = pv.rows.filter((r) => r.productId !== b.id).map((r) => r.key);
        const res = await applyShopStockSync(tx, keys);
        const get = async (id: string) => (await tx.product.findUnique({ where: { id } }))!.stock;
        ok((await get(a.id)) === 5 && (await get(c.id)) === 5, "a و c یکسان شدند");
        ok((await get(b.id)) === 200, "b بی‌تیک دست نخورد");
        ok((await tx.integMapping.findUnique({ where: { id: map.id } }))!.stock === 5, "عدد نگاشت هم ۵ شد");
        ok(res.updated >= 2, `نتیجه: ${JSON.stringify(res)}`);

        // رویداد باز دیگر = مانع
        await tx.accEvent.create({ data: { type: "PURCHASE_RECORDED", aggregateType: "StaffTask", aggregateId: "x", dedupeKey: `ssc:block:${order.id}` } });
        const blocked = await applyShopStockSync(tx, null).then(() => false, (err: Error) => /رویداد/.test(err.message));
        ok(blocked, "رویداد خرید باز اجرا را می‌بندد");
        throw new Rollback();
      },
      { timeout: 120_000 },
    )
    .catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
  console.log(fail ? `${fail} شکست` : "همه درست");
  await prisma.$disconnect();
  process.exit(fail ? 1 : 0);
}
main();
