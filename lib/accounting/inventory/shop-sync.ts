/**
 * یکسان‌سازی موجودی سایت با حسابداری داخلی — docs/plans/inventory-items.md بخش ۱۷.
 *
 * در حالت داخلی `Product.stock` **تفاضلی** نوشته می‌شود (تله‌ی ۱۵ در stock.ts): هر حرکت کاردکس
 * فقط تغییرش را روی موجودی سایت می‌گذارد. پس موجودی‌ای که پیش از روشن شدن حسابداری در سایت
 * بود (ورود از سایت قدیمی، ویرایش دستی) زیر همه‌ی فاکتورهای بعدی باقی می‌ماند. این ابزار
 * موجودی سایت را **مطلق** برابر کاردکس انبارهای قابل فروش می‌کند.
 *
 * - محصول بی‌تنوع: هدف = موجودی کالای هم‌شناسه در انبارهای `sellable`.
 * - تنوع وصل به کالا (`accItemId`): هدف = موجودی همان کالا؛ جمع محصول با `recomputeProductStock`.
 *   تنوع بی‌کالا و محصول تنوع‌دار در سطح خود محصول دست نمی‌خورند.
 * - سفارش سایتی که موجودی را کم کرده ولی فاکتور فروشش هنوز ثبت نشده (`SALE_ISSUED` باز روی
 *   `Order`) از هدف کم می‌شود تا دو بار کسر نشود. هر رویداد باز دیگرِ اثرگذار بر موجودی
 *   (ابطال، مرجوعی، سفارش بازارگاه، خرید) اجرا را می‌بندد تا اول پردازش شود.
 * - عدد نگاشت (`IntegMapping.stock`) محصولات بی‌تنوع هم با همان عدد یکی می‌شود؛ ارسال به
 *   بازارگاه‌ها با کار `SYNC_ALL_STOCK` (همان «ارسال موجودی») است.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recomputeProductStock } from "@/lib/variants";
import { AccError } from "../errors";
import { bundleIds, componentMoves, partsOf } from "@/lib/bundles";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const OPEN = ["PENDING", "BLOCKED", "FAILED"] as const;
const STOCK_EVENTS = ["SALE_ISSUED", "SALE_VOIDED", "SALE_RETURNED", "PURCHASE_RECORDED", "PURCHASE_RETURNED"];

export interface ShopSyncRow {
  /** `p:<productId>` یا `v:<variantId>` */
  key: string;
  productId: string;
  variantId: string | null;
  /** کالای حسابداری (شناسه‌ی کاردکس) */
  itemId: string;
  title: string;
  sku: string | null;
  image: string | null;
  site: number;
  /** جمع کاردکس انبارهای قابل فروش (ممکن است منفی باشد) */
  kardex: number;
  /** کسر سفارش‌های سایت بی‌فاکتور */
  pending: number;
  /** عدد نهایی سایت */
  target: number;
  /** کالا هیچ گردشی در کاردکس ندارد */
  noMoves: boolean;
}

export interface ShopSyncPreview {
  mode: string;
  warehouses: { id: string; name: string; sellable: boolean }[];
  rows: ShopSyncRow[];
  /** همه‌ی ردیف‌های بررسی‌شده (با یکسان‌ها) */
  checked: number;
  /** سفارش‌های سایت بی‌فاکتور که از هدف کم شدند */
  pendingOrders: number;
  /** رویدادهای باز دیگری که اجرا را می‌بندند */
  blockers: { type: string; aggregateType: string; status: string; count: number }[];
  marketplaces: string[];
}

export async function shopStockPreview(db: Db = prisma): Promise<ShopSyncPreview> {
  const settings = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { mode: true } });
  const mode = settings?.mode ?? "NONE";
  const warehouses = await db.accWarehouse.findMany({ orderBy: [{ isDefault: "desc" }, { code: "asc" }], select: { id: true, name: true, sellable: true } });
  const sellable = warehouses.filter((w) => w.sellable).map((w) => w.id);

  const [stocks, moved, products, variants, events, conns] = await Promise.all([
    sellable.length
      ? db.accStock.groupBy({ by: ["productId"], where: { warehouseId: { in: sellable } }, _sum: { qty: true } })
      : Promise.resolve([] as { productId: string; _sum: { qty: number | null } }[]),
    db.accStockMove.groupBy({ by: ["productId"], _count: { _all: true } }),
    // ست کالا ندارد؛ موجودی‌اش از اجزا ساخته می‌شود (docs/plans/bundles.md)
    db.product.findMany({ where: { isBundle: false }, select: { id: true, title: true, sku: true, mainImage: true, stock: true } }),
    db.productVariant.findMany({ where: { isActive: true }, select: { id: true, productId: true, accItemId: true, stock: true, sku: true, title: true } }),
    db.accEvent.groupBy({
      by: ["type", "aggregateType", "status"],
      where: { status: { in: [...OPEN] }, type: { in: STOCK_EVENTS } },
      _count: { _all: true },
    }),
    db.integConnection.findMany({
      where: { status: { in: ["CONNECTED", "SYNCING"] }, platform: { isActive: true, type: "MARKETPLACE" } },
      select: { platform: { select: { name: true } } },
    }),
  ]);

  const kardex = new Map(stocks.map((s) => [s.productId, s._sum.qty ?? 0]));
  const hasMoves = new Set(moved.map((m) => m.productId));

  // سفارش سایت پرداخت‌شده که فاکتورش هنوز در صف است: موجودی سایت کم شده، کاردکس نه
  const pendingOrderIds = (
    await db.accEvent.findMany({
      where: { status: { in: [...OPEN] }, type: "SALE_ISSUED", aggregateType: "Order" },
      select: { aggregateId: true },
    })
  ).map((e) => e.aggregateId);
  const pendingQty = new Map<string, number>();
  if (pendingOrderIds.length) {
    const items = await db.orderItem.findMany({ where: { orderId: { in: pendingOrderIds } }, select: { productId: true, variantId: true, qty: true, bundleSnapshot: true } });
    const bundles = await bundleIds(db, items.filter((i) => !i.variantId).map((i) => i.productId));
    for (const i of items) {
      // ردیف ست موجودی اجزا را کم کرده است
      const lines = bundles.has(i.productId) && !i.variantId ? componentMoves(await partsOf(db, i.productId, i.bundleSnapshot), i.qty) : [i];
      for (const l of lines) {
        const k = l.variantId ? `v:${l.variantId}` : `p:${l.productId}`;
        pendingQty.set(k, (pendingQty.get(k) ?? 0) + l.qty);
      }
    }
  }

  const byProduct = new Map<string, typeof variants>();
  for (const v of variants) byProduct.set(v.productId, [...(byProduct.get(v.productId) ?? []), v]);

  const all: ShopSyncRow[] = [];
  const make = (key: string, productId: string, variantId: string | null, itemId: string, title: string, sku: string | null, image: string | null, site: number): ShopSyncRow => {
    const k = kardex.get(itemId) ?? 0;
    const pending = pendingQty.get(key) ?? 0;
    return { key, productId, variantId, itemId, title, sku, image, site, kardex: k, pending, target: Math.max(0, k - pending), noMoves: !hasMoves.has(itemId) };
  };
  for (const p of products) {
    const vs = byProduct.get(p.id);
    if (vs?.length) {
      for (const v of vs) {
        if (!v.accItemId) continue;
        all.push(make(`v:${v.id}`, p.id, v.id, v.accItemId, `${p.title} — ${v.title}`, v.sku ?? p.sku, p.mainImage, v.stock));
      }
      continue;
    }
    all.push(make(`p:${p.id}`, p.id, null, p.id, p.title, p.sku, p.mainImage, p.stock));
  }

  const rows = all.filter((r) => r.site !== r.target).sort((a, b) => Math.abs(b.site - b.target) - Math.abs(a.site - a.target));
  const blockers = events
    .filter((e) => !(e.type === "SALE_ISSUED" && e.aggregateType === "Order"))
    .map((e) => ({ type: e.type, aggregateType: e.aggregateType, status: e.status, count: e._count._all }));

  return {
    mode,
    warehouses,
    rows,
    checked: all.length,
    pendingOrders: pendingOrderIds.length,
    blockers,
    marketplaces: conns.map((c) => c.platform.name),
  };
}

export interface ShopSyncResult {
  updated: number;
  products: number;
  mappings: number;
  jobs: number;
}

/**
 * اجرای یکسان‌سازی برای کلیدهای انتخاب‌شده (`keys` خالی = همه‌ی اختلاف‌ها). پیش‌نمایش داخل
 * همان تراکنش دوباره ساخته می‌شود تا عدد کهنه‌ی صفحه نوشته نشود.
 */
export async function applyShopStockSync(tx: Tx, keys: string[] | null): Promise<ShopSyncResult> {
  const first = await shopStockPreview(tx);
  if (first.mode !== "INTERNAL") throw new AccError("این ابزار فقط در حالت حسابداری داخلی کار می‌کند", 409);
  // هم‌زمانی با فاکتور و سفارش: همان قفل applyMoves روی کالاها، بعد پیش‌نمایش دوباره
  const want = keys ? new Set(keys) : null;
  const ids = new Set(first.rows.filter((r) => !want || want.has(r.key)).map((r) => r.itemId));
  for (const id of [...ids].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"accstock:" + id}))`;
  const preview = await shopStockPreview(tx);
  if (preview.blockers.length) {
    throw new AccError("چند رویداد حسابداری اثرگذار بر موجودی هنوز پردازش نشده؛ اول آن‌ها را در «حسابداری ← رویدادها» پردازش کنید", 409);
  }
  const rows = preview.rows.filter((r) => (!want || want.has(r.key)) && ids.has(r.itemId));
  if (!rows.length) return { updated: 0, products: 0, mappings: 0, jobs: 0 };

  const simple = rows.filter((r) => !r.variantId);
  const variantRows = rows.filter((r) => r.variantId);
  for (const r of simple) await tx.product.update({ where: { id: r.productId }, data: { stock: r.target } });
  for (const r of variantRows) await tx.productVariant.update({ where: { id: r.variantId! }, data: { stock: r.target } });
  if (variantRows.length) await recomputeProductStock(tx, [...new Set(variantRows.map((r) => r.productId))]);

  // عدد نگاشت محصولات بی‌تنوع — سفارش بازارگاه از همین عدد کم می‌کند (baseStock)
  let mappings = 0;
  if (simple.length) {
    const target = new Map(simple.map((r) => [r.productId, r.target]));
    const links = await tx.integMappingLink.findMany({
      where: { platformCode: "shop", isActive: true, externalId: { in: [...target.keys()] } },
      select: { mappingId: true, externalId: true },
    });
    for (const l of links) {
      await tx.integMapping.update({ where: { id: l.mappingId }, data: { stock: target.get(l.externalId)!, lastStockSyncAt: new Date() } });
      mappings++;
    }
  }

  // ارسال به بازارگاه‌ها — همان کار «ارسال موجودی» صفحه‌ی موجودی یکپارچه‌سازی
  let jobs = 0;
  const conns = await tx.integConnection.findMany({
    where: { status: { in: ["CONNECTED", "SYNCING"] }, platform: { isActive: true, type: "MARKETPLACE" } },
    select: { platformCode: true },
  });
  for (const c of conns) {
    const busy = await tx.integJob.findFirst({
      where: { platformCode: c.platformCode, type: "SYNC_ALL_STOCK", status: "PENDING" },
      select: { id: true },
    });
    if (busy) continue;
    await tx.integJob.create({ data: { platformCode: c.platformCode, type: "SYNC_ALL_STOCK", payload: {}, priority: 1, status: "PENDING" } });
    jobs++;
  }

  return { updated: rows.length, products: new Set(rows.map((r) => r.productId)).size, mappings, jobs };
}
