import { prisma } from "@/lib/prisma";
import { getAdapter } from "./adapter-registry";
import { decryptCredentials } from "./crypto";
import { writeLog } from "./log";
import { recordPushedStock } from "./snapshot";
import { isHesabanInvoicingAllowed } from "@/lib/accounting/settings";
import { productHasVariants } from "./variant-links";
import { deductVariantStock, recomputeProductStock } from "@/lib/variants";
import { adjustComponentStock, bundleParts, bundlesContaining, componentMoves } from "@/lib/bundles";

/**
 * قلم سفارش بازارگاه روی یک تنوع مشخص — موجودی همان تنوع در سایت کم یا زیاد
 * می‌شود. خود بازارگاه موجودی‌اش را کم کرده؛ بازارگاه‌های دیگر تنوع نمی‌شناسند،
 * پس ارسالی به آن‌ها نیست. docs/integrations/create-products.md
 */
export async function adjustVariantStockForOrder(
  sourcePlatformCode: string,
  externalId: string,
  shopVariantId: string,
  qty: number,
  direction: "decrement" | "restore",
): Promise<void> {
  const link = await prisma.integMappingLink.findUnique({
    where: { platformCode_externalId: { platformCode: sourcePlatformCode, externalId } },
    include: { mapping: { include: { links: { where: { platformCode: "shop", isActive: true } } } } },
  });
  const productId = link?.mapping.links[0]?.externalId;
  if (!link?.isActive || !link.mapping.isActive || !link.mapping.syncStockEnabled || !productId) return;

  const variant = await prisma.productVariant.findUnique({ where: { id: shopVariantId }, select: { productId: true, stock: true, title: true } });
  if (!variant || variant.productId !== productId) return;

  if (direction === "decrement") {
    await deductVariantStock(prisma, [{ productId, variantId: shopVariantId, qty }]);
  } else {
    await prisma.productVariant.update({ where: { id: shopVariantId }, data: { stock: variant.stock + qty } });
    await recomputeProductStock(prisma, [productId]);
  }

  await writeLog({
    platformCode:  sourcePlatformCode,
    operationType: "FETCH_ORDERS",
    direction:     "INBOUND",
    entityType:    "STOCK",
    entityId:      externalId,
    status:        "SUCCESS",
    responseData:  {
      action: direction === "decrement" ? "کسر موجودی تنوع (سفارش)" : "برگشت موجودی تنوع (لغو سفارش)",
      variant: variant.title, qty, from: variant.stock,
    },
  }).catch(() => {});
}

/** نوع پلتفرم — سرویسی که در تنظیمات خاموش شده null برمی‌گرداند و چیزی برایش ارسال نمی‌شود */
async function getPlatformType(platformCode: string): Promise<"ACCOUNTING" | "MARKETPLACE" | null> {
  const p = await prisma.integPlatform.findUnique({ where: { code: platformCode }, select: { type: true, isActive: true } });
  return p?.isActive ? p.type : null;
}


async function pushMappingStock(
  mappingId: string,
  stock: number,
  excludePlatformCode?: string,
): Promise<void> {
  const links = await prisma.integMappingLink.findMany({
    where: { mappingId, isActive: true },
  });

  for (const link of links) {
    if (link.platformCode === excludePlatformCode) continue;

    if (link.platformCode === "shop") {
      // محصول تنوع‌دار: Product.stock جمع تنوع‌هاست و فقط lib/variants می‌نویسد؛
      // عدد کلی نگاشت روی آن نوشته نمی‌شود (کسر تنوع جدا انجام می‌شود)
      if (await productHasVariants(link.externalId)) continue;
      // ست: موجودی را تریگر از اجزا می‌سازد (docs/plans/bundles.md)
      if ((await prisma.product.findUnique({ where: { id: link.externalId }, select: { isBundle: true } }))?.isBundle) continue;
      await prisma.product.update({
        where: { id: link.externalId },
        data:  { stock: Math.max(0, Math.floor(stock)) },
      }).catch(() => {});
      continue;
    }

    const platformType = await getPlatformType(link.platformCode);
    if (platformType !== "MARKETPLACE") continue; // حسابداری یا سرویس خاموش

    const adapter = getAdapter(link.platformCode);
    if (!adapter) {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_STOCK",
        direction:     "OUTBOUND",
        entityType:    "STOCK",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  "آداپتور این پلتفرم یافت نشد",
      }).catch(() => {});
      continue;
    }

    const connection = await prisma.integConnection.findFirst({
      where: { platformCode: link.platformCode, status: { in: ["CONNECTED", "SYNCING"] } },
    });
    if (!connection) {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_STOCK",
        direction:     "OUTBOUND",
        entityType:    "STOCK",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  "اتصال این پلتفرم برقرار نیست یا وضعیت CONNECTED/SYNCING ندارد",
      }).catch(() => {});
      continue;
    }
    if (!connection.syncStockEnabled) {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_STOCK",
        direction:     "OUTBOUND",
        entityType:    "STOCK",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  "همگام‌سازی موجودی برای این اتصال غیرفعال است — از صفحه اتصالات فعال کنید",
      }).catch(() => {});
      continue;
    }

    const credentials = decryptCredentials(connection.credentials);
    const start = Date.now();

    try {
      const result = await adapter.updateStock(credentials, [
        { platformProductId: link.externalId, stock: Math.max(0, Math.floor(stock)) },
      ]);

      if (result.failed.length > 0) {
        await writeLog({
          platformCode:  link.platformCode,
          operationType: "SYNC_STOCK",
          direction:     "OUTBOUND",
          entityType:    "STOCK",
          entityId:      link.externalId,
          status:        "ERROR",
          errorMessage:  result.failed[0]?.error ?? "خطای نامشخص از پلتفرم",
          durationMs:    Date.now() - start,
        }).catch(() => {});
      } else {
        await recordPushedStock(link.platformCode, link.externalId, Math.max(0, Math.floor(stock)))
          .catch(() => {});

        await writeLog({
          platformCode:  link.platformCode,
          operationType: "SYNC_STOCK",
          direction:     "OUTBOUND",
          entityType:    "STOCK",
          entityId:      link.externalId,
          status:        "SUCCESS",
          responseData:  { stock },
          durationMs:    Date.now() - start,
        }).catch(() => {});
      }
    } catch (err) {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_STOCK",
        direction:     "OUTBOUND",
        entityType:    "STOCK",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  err instanceof Error ? err.message : String(err),
        durationMs:    Date.now() - start,
      }).catch(() => {});
    }
  }
}



export async function resyncStockFromAccounting(
  jobId: string,
  accountingPlatformCode: string,
): Promise<{ updatedCount: number; pages: number }> {
  // حسابداری داخلی فعال است: موجودی از کاردکس پنل می‌آید، نه از حسابان
  // (docs/plans/accounting.md تله‌ی ۳) — دو نویسنده برای Product.stock یعنی عدد غلط
  if (!(await isHesabanInvoicingAllowed())) {
    await writeLog({
      jobId,
      platformCode:  accountingPlatformCode,
      operationType: "SYNC_ALL_STOCK",
      direction:     "INBOUND",
      entityType:    "STOCK",
      status:        "SUCCESS",
      responseData:  { skipped: "حسابداری داخلی فعال است؛ موجودی از حسابان خوانده نشد" },
    }).catch(() => {});
    return { updatedCount: 0, pages: 0 };
  }
  const connection = await prisma.integConnection.findFirst({
    where: { platformCode: accountingPlatformCode, status: { in: ["CONNECTED", "SYNCING"] } },
  });
  if (!connection) throw new Error(`اتصال ${accountingPlatformCode} برقرار نیست`);

  const adapter = getAdapter(accountingPlatformCode);
  if (!adapter) throw new Error(`آداپتور ${accountingPlatformCode} یافت نشد`);

  const credentials = decryptCredentials(connection.credentials);

  let page = 1;
  let hasMore = true;
  let updatedCount = 0;

  while (hasMore) {
    const result = await adapter.fetchProducts(credentials, page, 100);

    for (const item of result.items) {
      if (item.stock === undefined) continue;

      const link = await prisma.integMappingLink.findUnique({
        where: { platformCode_externalId: { platformCode: accountingPlatformCode, externalId: item.platformId } },
        include: { mapping: true },
      });

      if (!link?.isActive || !link.mapping.isActive || !link.mapping.syncStockEnabled) continue;

      const newStock = Math.max(0, Math.floor(item.stock));

      await prisma.integMapping.update({
        where: { id: link.mappingId },
        data: {
          stock:            newStock,
          lastHesabanStock: newStock,
          lastStockSyncAt:  new Date(),
        },
      });

      await pushMappingStock(link.mappingId, newStock, accountingPlatformCode);
      updatedCount++;
    }

    hasMore = result.hasMore;
    page++;
  }

  await prisma.integConnection.updateMany({
    where: { platformCode: accountingPlatformCode },
    data:  { lastSyncAt: new Date() },
  });

  await writeLog({
    jobId,
    platformCode:  accountingPlatformCode,
    operationType: "SYNC_ALL_STOCK",
    direction:     "INBOUND",
    entityType:    "STOCK",
    status:        "SUCCESS",
    responseData:  { updatedCount, pages: page - 1 },
  }).catch(() => {});

  return { updatedCount, pages: page - 1 };
}



/**
 * موجودی پایه‌ی نگاشت: اگر محصول سایت (بی‌تنوع) در نگاشت هست، موجودی واقعی
 * همان محصول، وگرنه عدد ذخیره‌شده‌ی نگاشت.
 *
 * چرا: نگاشتی که دستی ساخته می‌شد موجودی ۰ داشت و در حالت بی‌حسابداری یا
 * حسابداری داخلی کسی آن را پر نمی‌کرد؛ اولین سفارش بازارگاه «۰ − ۱» را به سایت و
 * همه‌ی بازارگاه‌ها می‌فرستاد. موجودی سایت در این دو حالت مرجع است
 * (docs/integrations/settings-and-guide.md بخش «منبع موجودی»).
 */
async function baseStock(mappingId: string, fallback: number): Promise<{ stock: number; fromShop: boolean; tracked: boolean }> {
  const shop = await prisma.integMappingLink.findFirst({
    where: { mappingId, platformCode: "shop", isActive: true },
    select: { externalId: true },
  });
  if (!shop || (await productHasVariants(shop.externalId))) return { stock: fallback, fromShop: false, tracked: false };
  const p = await prisma.product.findUnique({ where: { id: shop.externalId }, select: { stock: true, trackStock: true } });
  if (!p) return { stock: fallback, fromShop: false, tracked: false };
  // tracked: سفارش سایت موجودی همین محصول را خودش کم/زیاد کرده است (deductStockForOrderItems)
  return { stock: Math.max(0, p.stock), fromShop: true, tracked: p.trackStock };
}

// برگرداندن موجودی نگاشت هنگام لغو سفارش (معکوس decrement) + push به پلتفرم‌ها
export async function restoreMappingStockForCancel(
  sourcePlatformCode: string,
  externalId: string,
  qty: number,
): Promise<void> {
  const link = await prisma.integMappingLink.findUnique({
    where: { platformCode_externalId: { platformCode: sourcePlatformCode, externalId } },
    include: { mapping: true },
  });

  if (!link?.isActive || !link.mapping.isActive || !link.mapping.syncStockEnabled) return;

  if (sourcePlatformCode !== "shop") {
    const bid = await shopBundleOf(link.mappingId);
    if (bid) return bundleOrderStock(sourcePlatformCode, externalId, bid, qty, "restore");
  }

  // لغو سفارش سایت: موجودی سایت را مسیر لغو خودش برمی‌گرداند؛ اینجا فقط هم‌تراز می‌شود
  const base = await baseStock(link.mappingId, link.mapping.stock);
  const newStock = sourcePlatformCode === "shop" && base.tracked ? base.stock : base.stock + qty;

  await prisma.integMapping.update({
    where: { id: link.mappingId },
    data:  { stock: newStock },
  });

  await writeLog({
    platformCode:  sourcePlatformCode,
    operationType: "FETCH_ORDERS",
    direction:     "INBOUND",
    entityType:    "STOCK",
    entityId:      externalId,
    status:        "SUCCESS",
    responseData:  { action: "برگشت موجودی (لغو سفارش)", qty, from: base.stock, to: newStock },
  }).catch(() => {});

  await pushMappingStock(link.mappingId, newStock, sourcePlatformCode);
}

export async function decrementMappingStockForOrder(
  sourcePlatformCode: string,
  externalId: string,
  qty: number,
): Promise<void> {
  const link = await prisma.integMappingLink.findUnique({
    where: { platformCode_externalId: { platformCode: sourcePlatformCode, externalId } },
    include: { mapping: true },
  });

  if (!link?.isActive || !link.mapping.isActive || !link.mapping.syncStockEnabled) {
    // سفارش مارکت‌پلیس برای محصول بدون نگاشت/غیرفعال — باید در لاگ ادمین دیده شود
    if (sourcePlatformCode !== "shop") {
      await writeLog({
        platformCode:  sourcePlatformCode,
        operationType: "FETCH_ORDERS",
        direction:     "INBOUND",
        entityType:    "STOCK",
        entityId:      externalId,
        status:        "ERROR",
        errorMessage:  link
          ? "نگاشت یا همگام‌سازی موجودی این محصول غیرفعال است — کسر موجودی انجام نشد"
          : "سفارش برای محصولی بدون نگاشت — کسر موجودی انجام نشد (شناسه محصول پلتفرم را در نگاشت لینک کنید)",
      }).catch(() => {});
    }
    return;
  }

  if (sourcePlatformCode !== "shop") {
    const bid = await shopBundleOf(link.mappingId);
    if (bid) return bundleOrderStock(sourcePlatformCode, externalId, bid, qty, "decrement");
  }

  // سفارش سایت: موجودی محصول همین حالا کم شده (deductStockForOrderItems) — همان عدد مرجع است.
  // سفارش بازارگاه: از موجودی واقعی سایت کم می‌شود، نه از عدد کهنه‌ی نگاشت.
  const base = await baseStock(link.mappingId, link.mapping.stock);
  const newStock = sourcePlatformCode === "shop" && base.tracked ? base.stock : Math.max(0, base.stock - qty);

  await prisma.integMapping.update({
    where: { id: link.mappingId },
    data:  { stock: newStock },
  });

  await writeLog({
    platformCode:  sourcePlatformCode,
    operationType: "FETCH_ORDERS",
    direction:     "INBOUND",
    entityType:    "STOCK",
    entityId:      externalId,
    status:        "SUCCESS",
    responseData:  { action: "کسر موجودی سفارش", qty, from: base.stock, to: newStock },
  }).catch(() => {});

  await pushMappingStock(link.mappingId, newStock, sourcePlatformCode);
}

// ── ست (docs/plans/bundles.md) ─────────────────────────────────────

/** محصول سایتِ این نگاشت اگر ست است */
async function shopBundleOf(mappingId: string): Promise<string | null> {
  const shop = await prisma.integMappingLink.findFirst({
    where: { mappingId, platformCode: "shop", isActive: true },
    select: { externalId: true },
  });
  if (!shop) return null;
  const p = await prisma.product.findUnique({ where: { id: shop.externalId }, select: { isBundle: true } });
  return p?.isBundle ? shop.externalId : null;
}

/**
 * سفارش یا لغو بازارگاهی یک ست: موجودی سایت اجزا کم/زیاد، نگاشت هر جزء ساده ارسال، و
 * عدد تازه‌ی ست (تریگر) به نگاشت ست و ست‌های هم‌جزء. تنوع‌ها را دور تنوع بازارگاه می‌فرستد.
 */
async function bundleOrderStock(
  sourcePlatformCode: string,
  externalId: string,
  bundleId: string,
  qty: number,
  direction: "decrement" | "restore",
): Promise<void> {
  const parts = (await bundleParts(prisma, [bundleId])).get(bundleId) ?? [];
  const moves = componentMoves(parts, qty);
  await adjustComponentStock(prisma, moves, direction);
  for (const m of moves.filter((x) => !x.variantId)) {
    if (direction === "decrement") await decrementMappingStockForOrder("shop", m.productId, m.qty).catch(() => {});
    else await restoreMappingStockForCancel("shop", m.productId, m.qty).catch(() => {});
  }
  await pushBundleMappings(moves.map((m) => m.productId), [bundleId], { bundleId, platformCode: sourcePlatformCode });

  await writeLog({
    platformCode:  sourcePlatformCode,
    operationType: "FETCH_ORDERS",
    direction:     "INBOUND",
    entityType:    "STOCK",
    entityId:      externalId,
    status:        "SUCCESS",
    responseData:  {
      action: direction === "decrement" ? "کسر موجودی اجزای ست (سفارش)" : "برگشت موجودی اجزای ست (لغو سفارش)",
      qty,
      parts: parts.map((p) => `${p.title} × ${p.qty * qty}`),
    },
  }).catch(() => {});
}

/**
 * موجودی تازه‌ی ست‌ها (ساخته‌ی تریگر) ← عدد نگاشت و همه‌ی بازارگاه‌ها.
 * ست‌های شامل `componentIds` و `extraBundleIds`؛ `exclude` = بازارگاهی که خودش موجودی ست را کم کرده.
 */
export async function pushBundleMappings(
  componentIds: string[],
  extraBundleIds: string[] = [],
  exclude?: { bundleId: string; platformCode: string },
): Promise<void> {
  const ids = [...new Set([...(await bundlesContaining(prisma, componentIds)), ...extraBundleIds])];
  if (!ids.length) return;
  const links = await prisma.integMappingLink.findMany({
    where:   { platformCode: "shop", isActive: true, externalId: { in: ids } },
    include: { mapping: { select: { id: true, isActive: true, syncStockEnabled: true } } },
  });
  if (!links.length) return;
  const stock = new Map(
    (await prisma.product.findMany({ where: { id: { in: links.map((l) => l.externalId) }, isBundle: true }, select: { id: true, stock: true } })).map((p) => [p.id, p.stock]),
  );
  for (const l of links) {
    const value = stock.get(l.externalId);
    if (value === undefined || !l.mapping.isActive || !l.mapping.syncStockEnabled) continue;
    await prisma.integMapping.update({ where: { id: l.mapping.id }, data: { stock: value } }).catch(() => {});
    await pushMappingStock(l.mapping.id, value, exclude?.bundleId === l.externalId ? exclude.platformCode : "shop").catch(() => {});
  }
}

/**
 * موجودی دستی یک نگاشت — فقط برای کسب‌وکار بی‌حسابداری (منبع `site`).
 * موجودی محصول سایت (بی‌تنوع) و نگاشت هر دو همین عدد می‌شوند و به همه‌ی
 * بازارگاه‌های نگاشت ارسال می‌شود. docs/integrations/settings-and-guide.md
 */
export async function setManualMappingStock(mappingId: string, stock: number): Promise<void> {
  const value = Math.max(0, Math.floor(stock));
  const shop = await prisma.integMappingLink.findFirst({
    where: { mappingId, platformCode: "shop", isActive: true },
    select: { externalId: true },
  });
  if (shop && (await productHasVariants(shop.externalId))) {
    throw new Error("این محصول تنوع دارد؛ موجودی هر تنوع را در صفحه‌ی محصول وارد کنید");
  }
  if (shop && (await prisma.product.findUnique({ where: { id: shop.externalId }, select: { isBundle: true } }))?.isBundle) {
    throw new Error("این محصول ست است؛ موجودی‌اش از اجزا حساب می‌شود — موجودی اجزا را تغییر دهید");
  }
  await prisma.integMapping.update({ where: { id: mappingId }, data: { stock: value, lastStockSyncAt: new Date() } });
  // ارسال به سایت (پایین در pushMappingStock) و همه‌ی بازارگاه‌ها
  await pushMappingStock(mappingId, value);
}
