/**
 * محصول ترکیبی (ست) — docs/plans/bundles.md.
 *
 * ست یک محصول سایت است با اجزای ثابت (محصول ساده یا تنوع مشخص). کالای حسابداری
 * ندارد: موجودی و قیمتش را تریگر `shop_bundle_*` از اجزا می‌سازد و فروشش در
 * فاکتور به ردیف‌های جزء باز می‌شود.
 *
 * ⚠️ `Product.stock/price/salePrice` ست را از اینجا ننویسید — تریگر BEFORE روی
 *    هر UPDATE آن را از اجزا دوباره حساب می‌کند.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { effectivePrice, recomputeProductStock } from "@/lib/variants";

type Db = Prisma.TransactionClient | typeof prisma;

/** یک جزء در لحظه‌ی فروش — روی `OrderItem.bundleSnapshot` و `IntegOrder.bundleSnapshot` */
export interface BundlePart {
  productId: string;
  variantId: string | null;
  /** کالای حسابداری: کالای تنوع اگر وصل است، وگرنه کالای هم‌شناسه‌ی محصول */
  itemId: string;
  title: string;
  /** تعداد این جزء در **یک** ست */
  qty: number;
  /** قیمت مؤثر تکی جزء (تومان، رشته برای JSON) */
  unitPrice: string;
}

export class BundleError extends Error {
  status = 400;
}

/** محصول‌های ست از میان شناسه‌ها */
export async function bundleIds(db: Db, productIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(productIds)].filter(Boolean);
  if (!ids.length) return new Set();
  const rows = await db.product.findMany({ where: { id: { in: ids }, isBundle: true }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** ترکیب فعلی ست‌ها با قیمت مؤثر همین لحظه */
export async function bundleParts(db: Db, bundleIdList: string[]): Promise<Map<string, BundlePart[]>> {
  const out = new Map<string, BundlePart[]>();
  const ids = [...new Set(bundleIdList)];
  if (!ids.length) return out;
  const items = await db.productBundleItem.findMany({
    where: { bundleId: { in: ids } },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: {
      product: { select: { id: true, title: true, price: true, salePrice: true } },
      variant: { select: { id: true, title: true, price: true, salePrice: true, accItemId: true } },
    },
  });
  for (const i of items) {
    const e = effectivePrice(i.product, i.variant);
    const unit = e.salePrice && e.salePrice > 0n ? e.salePrice : e.price;
    const part: BundlePart = {
      productId: i.productId,
      variantId: i.variantId,
      itemId: i.variant?.accItemId ?? i.productId,
      title: i.variant ? `${i.product.title} — ${i.variant.title}` : i.product.title,
      qty: i.qty,
      unitPrice: unit.toString(),
    };
    const list = out.get(i.bundleId) ?? [];
    list.push(part);
    out.set(i.bundleId, list);
  }
  return out;
}

/** عکس ذخیره‌شده، وگرنه ترکیب فعلی (سفارش پیش از ذخیره‌ی عکس، وب‌هوک تپسی) */
export async function partsOf(db: Db, bundleId: string, snapshot: Prisma.JsonValue | null | undefined): Promise<BundlePart[]> {
  if (Array.isArray(snapshot) && snapshot.length) return snapshot as unknown as BundlePart[];
  return (await bundleParts(db, [bundleId])).get(bundleId) ?? [];
}

export interface ExpandedLine {
  part: BundlePart;
  /** تعداد کل این جزء = تعداد ست × تعداد جزء */
  qty: number;
  unitPrice: bigint;
  /** تخفیف کل ردیف (سهم تخفیف ست) */
  discount: bigint;
  /** مبلغ خالص ردیف = فی × تعداد − تخفیف */
  net: bigint;
}

/**
 * باز کردن `bundleQty` ست با مبلغ کل `paidTotal` به ردیف‌های جزء.
 * مبلغ به نسبت قیمت تکی اجزا پخش می‌شود و باقی گرد به ردیف آخر می‌رود. ردیفی که
 * سهمش از قیمت تکی کمتر است فی تکی و تخفیف می‌گیرد؛ سهم بیشتر (قیمت بازارگاه با
 * افزایش) فی را بالا می‌برد.
 */
export function expandBundle(parts: BundlePart[], bundleQty: number, paidTotal: bigint): ExpandedLine[] {
  if (!parts.length) return [];
  const rows = parts.map((p) => {
    const qty = p.qty * bundleQty;
    const unit = BigInt(p.unitPrice || "0");
    return { part: p, qty, unit, gross: unit * BigInt(qty) };
  });
  const totalGross = rows.reduce((s, r) => s + r.gross, 0n);
  const totalQty = rows.reduce((s, r) => s + BigInt(r.qty), 0n);
  const paid = paidTotal < 0n ? 0n : paidTotal;
  let left = paid;
  return rows.map((r, idx) => {
    let alloc: bigint;
    if (idx === rows.length - 1) alloc = left;
    else if (totalGross > 0n) alloc = (paid * r.gross) / totalGross;
    else alloc = (paid * BigInt(r.qty)) / (totalQty || 1n);
    left -= alloc;
    const q = BigInt(r.qty);
    if (alloc <= r.gross) return { part: r.part, qty: r.qty, unitPrice: r.unit, discount: r.gross - alloc, net: alloc };
    const unit = (alloc + q - 1n) / q;
    return { part: r.part, qty: r.qty, unitPrice: unit, discount: unit * q - alloc, net: alloc };
  });
}

/** اجزای یک ردیف سفارش ست ← محصول/تنوع و تعداد کل */
export function componentMoves(parts: BundlePart[], bundleQty: number) {
  return parts.map((p) => ({ productId: p.productId, variantId: p.variantId, qty: p.qty * bundleQty }));
}

/**
 * کسر یا برگشت موجودی سایت اجزا — هم‌رفتار `deductStockForOrderItems`: محصول ساده فقط
 * با ردیابی روشن، تنوع با جمع محصولش. ست‌ها را تریگر به‌روز می‌کند.
 */
export async function adjustComponentStock(
  db: Db,
  moves: { productId: string; variantId: string | null; qty: number }[],
  direction: "decrement" | "restore",
) {
  if (!moves.length) return;
  const sign = direction === "decrement" ? -1 : 1;
  const tracked = new Set(
    (await db.product.findMany({ where: { id: { in: moves.map((m) => m.productId) }, trackStock: true }, select: { id: true } })).map((p) => p.id),
  );
  const variantProducts: string[] = [];
  for (const m of moves) {
    if (m.variantId) {
      const v = await db.productVariant.findUnique({ where: { id: m.variantId }, select: { stock: true, productId: true } });
      if (!v || v.productId !== m.productId) continue;
      await db.productVariant.update({ where: { id: m.variantId }, data: { stock: Math.max(0, v.stock + sign * m.qty) } });
      variantProducts.push(m.productId);
      continue;
    }
    if (!tracked.has(m.productId)) continue;
    const p = await db.product.findUnique({ where: { id: m.productId }, select: { stock: true } });
    if (p) await db.product.update({ where: { id: m.productId }, data: { stock: Math.max(0, p.stock + sign * m.qty) } });
  }
  if (variantProducts.length) await recomputeProductStock(db, variantProducts);
}

/** ست‌هایی که این محصول‌ها جزء آن‌اند */
export async function bundlesContaining(db: Db, productIds: string[]): Promise<string[]> {
  const ids = [...new Set(productIds)].filter(Boolean);
  if (!ids.length) return [];
  const rows = await db.productBundleItem.findMany({ where: { productId: { in: ids } }, select: { bundleId: true }, distinct: ["bundleId"] });
  return rows.map((r) => r.bundleId);
}

// ── ادمین ──────────────────────────────────────────────────────────

export interface BundleAdmin {
  product: { id: string; title: string; isBundle: boolean; stock: number; price: string; salePrice: string | null; trackStock: boolean };
  settings: {
    priceMode: "PERCENT" | "AMOUNT" | "FIXED";
    discountPercent: number;
    discountAmount: string;
    fixedPrice: string | null;
    roundTo: number;
    stockCap: number | null;
    reserve: number;
  };
  items: {
    productId: string;
    variantId: string | null;
    qty: number;
    title: string;
    image: string | null;
    unitPrice: string;
    stock: number;
    isActive: boolean;
    trackStock: boolean;
  }[];
  /** این محصول جزء ست‌های دیگر است — نمی‌تواند خودش ست شود */
  usedIn: { id: string; title: string }[];
  /** تنوع دارد — نمی‌تواند ست شود */
  hasVariants: boolean;
}

export async function loadBundleAdmin(id: string, db: Db = prisma): Promise<BundleAdmin | null> {
  const p = await db.product.findUnique({
    where: { id },
    select: {
      id: true, title: true, isBundle: true, stock: true, price: true, salePrice: true, trackStock: true,
      bundle: true,
      bundleItems: {
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        include: {
          product: { select: { title: true, mainImage: true, price: true, salePrice: true, stock: true, isActive: true, trackStock: true } },
          variant: { select: { title: true, price: true, salePrice: true, stock: true, isActive: true } },
        },
      },
      inBundles: { select: { bundle: { select: { id: true, title: true } } } },
      _count: { select: { variants: true } },
    },
  });
  if (!p) return null;
  const s = p.bundle;
  return {
    product: { id: p.id, title: p.title, isBundle: p.isBundle, stock: p.stock, price: p.price.toString(), salePrice: p.salePrice?.toString() ?? null, trackStock: p.trackStock },
    settings: {
      priceMode: s?.priceMode ?? "PERCENT",
      discountPercent: (s?.discountBp ?? 0) / 100,
      discountAmount: (s?.discountAmount ?? 0n).toString(),
      fixedPrice: s?.fixedPrice?.toString() ?? null,
      roundTo: s?.roundTo ?? 1000,
      stockCap: s?.stockCap ?? null,
      reserve: s?.reserve ?? 0,
    },
    items: p.bundleItems.map((i) => {
      const e = effectivePrice(i.product, i.variant);
      return {
        productId: i.productId,
        variantId: i.variantId,
        qty: i.qty,
        title: i.variant ? `${i.product.title} — ${i.variant.title}` : i.product.title,
        image: i.product.mainImage,
        unitPrice: (e.salePrice && e.salePrice > 0n ? e.salePrice : e.price).toString(),
        stock: i.variant ? i.variant.stock : i.product.stock,
        isActive: i.product.isActive && (i.variant ? i.variant.isActive : true),
        trackStock: i.product.trackStock || !!i.variantId,
      };
    }),
    usedIn: p.inBundles.map((b) => b.bundle),
    hasVariants: p._count.variants > 0,
  };
}

export interface BundleInput {
  isBundle: boolean;
  priceMode: "PERCENT" | "AMOUNT" | "FIXED";
  discountPercent: number;
  discountAmount: bigint;
  fixedPrice: bigint | null;
  roundTo: number;
  stockCap: number | null;
  reserve: number;
  items: { productId: string; variantId: string | null; qty: number }[];
}

/**
 * ذخیره‌ی ست. روشن کردن ست روی محصولی که کالای حسابداری دارد: کالای بی‌گردش پاک،
 * گردش‌دار غیرفعال می‌شود (تصمیم ۳) — خروجی `note` همین را به کاربر می‌گوید.
 */
export async function saveBundle(tx: Prisma.TransactionClient, id: string, input: BundleInput): Promise<{ note: string | null }> {
  const p = await tx.product.findUnique({
    where: { id },
    select: { id: true, isBundle: true, _count: { select: { variants: true, inBundles: true } } },
  });
  if (!p) throw new BundleError("محصول پیدا نشد");

  if (!input.isBundle) {
    if (p.isBundle) {
      await tx.productBundleItem.deleteMany({ where: { bundleId: id } });
      await tx.product.update({ where: { id }, data: { isBundle: false } });
    }
    return { note: p.isBundle ? "ست خاموش شد؛ قیمت و موجودی این محصول دوباره دستی است و کالای حسابداری‌اش با اولین فروش ساخته می‌شود" : null };
  }

  if (p._count.variants > 0) throw new BundleError("محصول تنوع‌دار نمی‌تواند ست باشد؛ تنوع‌ها را حذف کنید یا محصول تازه بسازید");
  if (p._count.inBundles > 0) throw new BundleError("این محصول جزء ست دیگری است و خودش نمی‌تواند ست باشد");

  // اجزا: یکتا، تعداد مثبت، بی‌ست، تنوع مال همان محصول، محصول تنوع‌دار فقط با تنوع
  const seen = new Set<string>();
  const items = input.items.filter((i) => i.productId && i.qty > 0);
  if (!items.length) throw new BundleError("حداقل یک جزء به ست اضافه کنید");
  const prods = await tx.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    select: { id: true, title: true, isBundle: true, _count: { select: { variants: true } } },
  });
  const pm = new Map(prods.map((x) => [x.id, x]));
  const vIds = items.map((i) => i.variantId).filter((x): x is string => !!x);
  const vars = new Map((vIds.length ? await tx.productVariant.findMany({ where: { id: { in: vIds } }, select: { id: true, productId: true } }) : []).map((v) => [v.id, v]));
  for (const i of items) {
    const x = pm.get(i.productId);
    if (!x) throw new BundleError("یکی از اجزا پیدا نشد");
    if (x.id === id) throw new BundleError("ست نمی‌تواند جزء خودش باشد");
    if (x.isBundle) throw new BundleError(`«${x.title}» خودش ست است؛ ست داخل ست مجاز نیست`);
    if (!Number.isInteger(i.qty) || i.qty < 1 || i.qty > 999) throw new BundleError(`تعداد «${x.title}» نامعتبر است`);
    if (i.variantId) {
      if (vars.get(i.variantId)?.productId !== x.id) throw new BundleError(`تنوع «${x.title}» نامعتبر است`);
    } else if (x._count.variants > 0) {
      throw new BundleError(`«${x.title}» تنوع دارد؛ رنگ/سایز مشخص را انتخاب کنید`);
    }
    const k = `${i.productId}|${i.variantId ?? ""}`;
    if (seen.has(k)) throw new BundleError(`«${x.title}» دو بار آمده؛ تعدادش را بیشتر کنید`);
    seen.add(k);
  }

  const pct = Math.round((Number(input.discountPercent) || 0) * 100);
  if (pct < 0 || pct > 9900) throw new BundleError("درصد تخفیف باید بین ۰ و ۹۹ باشد");
  if (input.priceMode === "FIXED" && (!input.fixedPrice || input.fixedPrice <= 0n)) throw new BundleError("قیمت ثابت ست را وارد کنید");
  if (input.discountAmount < 0n) throw new BundleError("مبلغ تخفیف نامعتبر است");
  const settings = {
    priceMode: input.priceMode,
    discountBp: pct,
    discountAmount: input.discountAmount,
    fixedPrice: input.priceMode === "FIXED" ? input.fixedPrice : null,
    roundTo: Math.max(0, Math.floor(input.roundTo || 0)),
    stockCap: input.stockCap === null || input.stockCap === undefined ? null : Math.max(0, Math.floor(input.stockCap)),
    reserve: Math.max(0, Math.floor(input.reserve || 0)),
  };

  let note: string | null = null;
  if (!p.isBundle) note = await retireOwnItem(tx, id);

  await tx.product.update({ where: { id }, data: { isBundle: true } });
  await tx.productBundle.upsert({ where: { productId: id }, create: { productId: id, ...settings }, update: settings });
  await tx.productBundleItem.deleteMany({ where: { bundleId: id } });
  await tx.productBundleItem.createMany({
    data: items.map((i, idx) => ({ bundleId: id, productId: i.productId, variantId: i.variantId, qty: i.qty, sortOrder: idx })),
  });
  return { note };
}

/** کالای هم‌شناسه‌ی محصولی که ست می‌شود — بی‌گردش پاک، گردش‌دار غیرفعال */
async function retireOwnItem(tx: Prisma.TransactionClient, id: string): Promise<string | null> {
  const item = await tx.accItem.findUnique({ where: { id }, select: { id: true, code: true } });
  if (!item) return null;
  const { itemUses, USE_LABEL } = await import("@/lib/accounting/inventory/retire");
  const uses = ((await itemUses(tx, [id])).get(id) ?? []).filter((u) => u !== "product");
  if (!uses.length) {
    // همان پاک کردن `retireItems`: ردیف‌های صفرِ موجودی و بها بی‌کلید خارجی‌اند
    await tx.accStock.deleteMany({ where: { productId: id } });
    await tx.accProductCost.deleteMany({ where: { productId: id } });
    await tx.accItem.delete({ where: { id } });
    return null;
  }
  await tx.accItem.update({ where: { id }, data: { isActive: false, sellOnline: false } });
  return `کالای حسابداری قبلی این محصول (کد ${item.code}) گردش دارد (${uses.map((u) => USE_LABEL[u]).join("، ")})؛ پاک نشد و غیرفعال شد. اگر موجودی دارد با انبارگردانی یا حواله تکلیفش را روشن کنید.`;
}

/** جستجوی جزء برای فرم ست: محصول ساده یا تنوع‌های محصول تنوع‌دار */
export async function searchParts(q: string, excludeId: string, db: Db = prisma) {
  const term = q.trim();
  if (!term) return [];
  const products = await db.product.findMany({
    where: {
      id: { not: excludeId },
      isBundle: false,
      OR: [{ title: { contains: term, mode: "insensitive" } }, { sku: { contains: term, mode: "insensitive" } }, { id: term }],
    },
    take: 15,
    orderBy: { updatedAt: "desc" },
    select: {
      id: true, title: true, mainImage: true, price: true, salePrice: true, stock: true, isActive: true,
      variants: { where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, title: true, price: true, salePrice: true, stock: true } },
    },
  });
  type Hit = { productId: string; variantId: string | null; title: string; image: string | null; unitPrice: string; stock: number; isActive: boolean };
  return products.flatMap((p): Hit[] => {
    if (p.variants.length) {
      return p.variants.map((v) => {
        const e = effectivePrice(p, v);
        return { productId: p.id, variantId: v.id, title: `${p.title} — ${v.title}`, image: p.mainImage, unitPrice: (e.salePrice && e.salePrice > 0n ? e.salePrice : e.price).toString(), stock: v.stock, isActive: p.isActive };
      });
    }
    const unit = p.salePrice && p.salePrice > 0n ? p.salePrice : p.price;
    return [{ productId: p.id, variantId: null, title: p.title, image: p.mainImage, unitPrice: unit.toString(), stock: p.stock, isActive: p.isActive }];
  });
}

/** اجزای ست برای صفحه‌ی محصول فروشگاه */
export async function loadBundleView(productId: string, db: Db = prisma) {
  const items = await db.productBundleItem.findMany({
    where: { bundleId: productId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: {
      product: { select: { title: true, slug: true, mainImage: true, price: true, salePrice: true, isActive: true } },
      variant: { select: { title: true, price: true, salePrice: true } },
    },
  });
  return items.map((i) => {
    const e = effectivePrice(i.product, i.variant);
    return {
      title: i.variant ? `${i.product.title} — ${i.variant.title}` : i.product.title,
      slug: i.product.isActive ? i.product.slug : null,
      image: i.product.mainImage,
      qty: i.qty,
      unitPrice: (e.salePrice && e.salePrice > 0n ? e.salePrice : e.price).toString(),
    };
  });
}
