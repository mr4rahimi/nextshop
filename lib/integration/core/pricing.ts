import { prisma } from "@/lib/prisma";
import type { IntegPriceRule, IntegPriceRuleTier } from "@prisma/client";
import { getAdapter } from "./adapter-registry";
import { decryptCredentials } from "./crypto";
import { writeLog } from "./log";
import { applyDiscount } from "@/lib/integration/types";
import { recordPushedPrice } from "./snapshot";
import { resolveDiscountForPush, resolveDiscountsForPush, recordDiscountPush, findDiscountWindowChanges } from "./discount";
import { enqueue } from "./queue";
import type { PriceUpdate } from "@/lib/integration/types";

type RuleWithTiers = IntegPriceRule & { tiers: IntegPriceRuleTier[] };

// ── محاسبه‌ی سود بر اساس موجودی (tier) ───────────────────────────────

function resolveMarginPercent(rule: RuleWithTiers, stock: number): number {
  const sorted = [...rule.tiers].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const tier of sorted) {
    const minOk = tier.minStock == null || stock >= tier.minStock;
    const maxOk = tier.maxStock == null || stock < tier.maxStock;
    if (minOk && maxOk) return tier.marginPercent;
  }
  return rule.marginPercent;
}

function costAmount(type: "FIXED" | "PERCENT", value: number, base: number): number {
  return type === "PERCENT" ? (value / 100) * base : value;
}

// ── محاسبه‌ی قیمت نهایی: هزینه‌ها اول، سود آخر ────────────────────────

export function calculatePrice(rule: RuleWithTiers, purchasePrice: number, stock: number): number {
  const margin = resolveMarginPercent(rule, stock);

  const feeAmount       = (rule.feePercent / 100) * purchasePrice;
  const shippingAmount  = costAmount(rule.shippingType,  rule.shippingValue,  purchasePrice);
  const packagingAmount = costAmount(rule.packagingType, rule.packagingValue, purchasePrice);
  const miscAmount      = costAmount(rule.miscType,      rule.miscValue,      purchasePrice);

  const subtotal = purchasePrice + feeAmount + shippingAmount + packagingAmount + miscAmount;
  const final    = subtotal * (1 + margin / 100);

  if (rule.roundTo && rule.roundTo > 0) {
    return Math.ceil(final / rule.roundTo) * rule.roundTo;
  }
  return Math.round(final);
}

// ── پیدا کردن اولین قانون فعال و منطبق برای یک پلتفرم/محصول ──────────

/** همه‌ی قوانین فعال، به ترتیب اولویت. برای محاسبه‌ی گروهی یک بار صدا بزنید. */
export async function loadActiveRules(): Promise<RuleWithTiers[]> {
  return prisma.integPriceRule.findMany({
    where:   { isActive: true },
    orderBy: { priority: "asc" },
    include: { tiers: true },
  });
}

/**
 * اولین قانونِ منطبق از فهرست از پیش خوانده‌شده — خالص و بدون کوئری.
 * پیش‌نمایش قیمت ده‌ها محصول × چند پلتفرم را می‌سازد، پس نباید به ازای هر
 * ترکیب دوباره کل جدول قوانین را بخواند.
 */
export function pickRule(
  rules: RuleWithTiers[],
  platformCode: string,
  shopProduct: { categoryId: string; brandId: string | null } | null,
): RuleWithTiers | null {
  for (const rule of rules) {
    if (rule.targetPlatforms.length > 0 && !rule.targetPlatforms.includes(platformCode)) continue;

    if (rule.scopeCategoryIds.length > 0) {
      if (!shopProduct || !rule.scopeCategoryIds.includes(shopProduct.categoryId)) continue;
    }
    if (rule.scopeBrandIds.length > 0) {
      if (!shopProduct?.brandId || !rule.scopeBrandIds.includes(shopProduct.brandId)) continue;
    }

    return rule;
  }
  return null;
}

async function findApplicableRule(
  platformCode: string,
  shopProduct: { categoryId: string; brandId: string | null } | null,
): Promise<RuleWithTiers | null> {
  return pickRule(await loadActiveRules(), platformCode, shopProduct);
}

// ── Push قیمت محاسبه‌شده‌ی یک mapping به همه‌ی لینک‌های فعال ──────────

// آمار واقعی هر ارسال. بدون این، لاگ SYNC_ALL_PRICE حتی وقتی هیچ پلتفرمی
// قیمت نگرفته «موفق» ثبت می‌شد و خرابی یک ماه دیده نشد.
export interface PricePushResult {
  pushed:  number;
  failed:  number;
  skipped: number;
}

function emptyResult(): PricePushResult {
  return { pushed: 0, failed: 0, skipped: 0 };
}

async function pushMappingPrice(mapping: {
  id: string;
  purchasePrice: number | null;
  stock: number;
}): Promise<PricePushResult> {
  const tally = emptyResult();
  if (mapping.purchasePrice == null) return tally;

  const links = await prisma.integMappingLink.findMany({
    where: { mappingId: mapping.id, isActive: true },
  });

  const shopLink = links.find((l) => l.platformCode === "shop");
  const shopProduct = shopLink
    ? await prisma.product.findUnique({
        where:  { id: shopLink.externalId },
        select: { categoryId: true, brandId: true },
      })
    : null;

  for (const link of links) {
    const platform = await prisma.integPlatform.findUnique({ where: { code: link.platformCode } });
    if (platform?.type === "ACCOUNTING") { tally.skipped++; continue; } // به حسابداری قیمت پوش نمی‌کنیم
    if (link.platformCode !== "shop" && platform && !platform.isActive) { tally.skipped++; continue; } // سرویس در تنظیمات خاموش است

    const rule = await findApplicableRule(link.platformCode, shopProduct);
    if (!rule) {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_PRICE",
        direction:     "OUTBOUND",
        entityType:    "PRICE",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  "هیچ قانون قیمت فعالی برای این پلتفرم/محصول پیدا نشد",
      }).catch(() => {});
      tally.failed++;
      continue;
    }

    const price = calculatePrice(rule, mapping.purchasePrice, mapping.stock);

    if (link.platformCode === "shop") {
      await prisma.product.update({
        where: { id: link.externalId },
        data:  { price: BigInt(Math.round(price)) },
      }).catch(() => {});
      tally.pushed++;
      continue;
    }

    // تخفیفی که باید همراه قیمت جدید برود — لینک تحت مدیریت از پنل ما می‌آید،
    // لینک آزاد از کش پلتفرم. جزئیات در docs/integrations/discounts.md
    const loaded = await resolveDiscountForPush(link.platformCode, link.externalId);
    if (loaded === "UNKNOWN") {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_PRICE",
        direction:     "OUTBOUND",
        entityType:    "PRICE",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  "وضعیت تخفیف این محصول نامشخص است — این لینک «تحت مدیریت پنل» نیست و کش پلتفرم هم خالی است. یا «دریافت محصولات» را اجرا کنید یا از صفحه‌ی تخفیف‌ها مدیریت پنل را روشن کنید",
      }).catch(() => {});
      tally.failed++;
      continue;
    }
    const discount = loaded;

    const connection = await prisma.integConnection.findFirst({
      where: { platformCode: link.platformCode, status: { in: ["CONNECTED", "SYNCING"] } },
    });
    if (!connection) {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_PRICE",
        direction:     "OUTBOUND",
        entityType:    "PRICE",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  "اتصال این پلتفرم برقرار نیست",
      }).catch(() => {});
      tally.failed++;
      continue;
    }
    if (!connection.syncPriceEnabled) {
      await writeLog({
        platformCode:  link.platformCode,
        operationType: "SYNC_PRICE",
        direction:     "OUTBOUND",
        entityType:    "PRICE",
        entityId:      link.externalId,
        status:        "ERROR",
        errorMessage:  "همگام‌سازی قیمت برای این اتصال غیرفعال است — از صفحه اتصالات فعال کنید",
      }).catch(() => {});
      tally.failed++;
      continue;
    }

    const adapter = getAdapter(link.platformCode);
    if (!adapter?.updatePrice) { tally.skipped++; continue; }
    const credentials = decryptCredentials(connection.credentials);
    const start = Date.now();
    
    try {
      const { original, effective } = applyDiscount(price, discount);
      const result = await adapter.updatePrice(credentials, [
        {
          platformProductId: link.externalId,
          price:     original,
          salePrice: effective,
          discount,
        },
      ]);
    
      if (result.failed.length > 0) {
        await writeLog({
          platformCode: link.platformCode,
          operationType: "SYNC_PRICE",
          direction: "OUTBOUND",
          entityType: "PRICE",
          entityId: link.externalId,
          status: "ERROR",
          errorMessage:
            result.failed[0]?.error ?? "خطای نامشخص از پلتفرم",
          durationMs: Date.now() - start,
        }).catch(() => {});
        await recordDiscountPush(link.platformCode, link.externalId,
          result.failed[0]?.error ?? "خطای نامشخص از پلتفرم").catch(() => {});
        await enqueuePlatformPrices(link.platformCode, [mapping.id], 1).catch(() => {});
        tally.failed++;
      } else {
        // snapshot باید همین‌جا تازه شود؛ وگرنه سینک موجودیِ بعدی (که در
        // اسنپ‌شاپ قیمت را هم می‌فرستد) قیمت قدیمی را برمی‌گرداند.
        await recordPushedPrice(link.platformCode, link.externalId, original, discount)
          .catch(() => {});
        await recordDiscountPush(link.platformCode, link.externalId).catch(() => {});

        await writeLog({
          platformCode: link.platformCode,
          operationType: "SYNC_PRICE",
          direction: "OUTBOUND",
          entityType: "PRICE",
          entityId: link.externalId,
          status: "SUCCESS",
          responseData: discount
            ? { price: original, salePrice: effective, discountPercent: discount.percent }
            : { price: original },
          durationMs: Date.now() - start,
        }).catch(() => {});
        tally.pushed++;
      }
    } catch (err) {
      await writeLog({
        platformCode: link.platformCode,
        operationType: "SYNC_PRICE",
        direction: "OUTBOUND",
        entityType: "PRICE",
        entityId: link.externalId,
        status: "ERROR",
        errorMessage: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - start,
      }).catch(() => {});
      await recordDiscountPush(link.platformCode, link.externalId,
        err instanceof Error ? err.message : String(err)).catch(() => {});
      await enqueuePlatformPrices(link.platformCode, [mapping.id], 1).catch(() => {});
      tally.failed++;
    }

  }

  return tally;
}

// ── اعمال فوری قیمت یک نگاشت (بعد از ویرایش دستی قیمت خرید) ─────────
// بدون این، ویرایش دستی قیمت خرید فقط در دیتابیس می‌نشیند و تا وقتی کسی
// دکمه‌ی «همگام‌سازی قیمت» را نزند به هیچ پلتفرمی نمی‌رسد.
export async function pushPriceForMapping(mappingId: string): Promise<PricePushResult> {
  const mapping = await prisma.integMapping.findUnique({
    where:  { id: mappingId },
    select: { id: true, purchasePrice: true, stock: true, isActive: true, syncPriceEnabled: true },
  });
  if (!mapping?.isActive || !mapping.syncPriceEnabled) return emptyResult();

  const result = await pushMappingPrice(mapping);
  await prisma.integMapping.update({
    where: { id: mappingId },
    data:  { lastPriceSyncAt: new Date() },
  }).catch(() => {});
  return result;
}

// ── دکمه‌ی «بروزرسانی قیمت» — خواندن قیمت خرید از حسابداری + push به همه ──

export async function resyncPricesFromAccounting(
  jobId: string,
  accountingPlatformCode: string,
): Promise<{ updatedFromHesaban: number; pushedMappings: number }> {
  const connection = await prisma.integConnection.findFirst({
    where: { platformCode: accountingPlatformCode, status: { in: ["CONNECTED", "SYNCING"] } },
  });
  if (!connection) throw new Error(`اتصال ${accountingPlatformCode} برقرار نیست`);

  const adapter = getAdapter(accountingPlatformCode);
  if (!adapter) throw new Error(`آداپتور ${accountingPlatformCode} یافت نشد`);

  const credentials = decryptCredentials(connection.credentials);

  // ۱. خواندن قیمت خرید از حسابداری برای mapping‌های با منبع HESABAN
  let page = 1;
  let hasMore = true;
  let updatedFromHesaban = 0;

  while (hasMore) {
    const result = await adapter.fetchProducts(credentials, page, 100);

    for (const item of result.items) {
      if (item.purchasePrice == null) continue;

      const link = await prisma.integMappingLink.findUnique({
        where:   { platformCode_externalId: { platformCode: accountingPlatformCode, externalId: item.platformId } },
        include: { mapping: true },
      });

      if (!link?.isActive || !link.mapping.isActive) continue;
      if (link.mapping.purchasePriceSource !== "HESABAN") continue;

      await prisma.integMapping.update({
        where: { id: link.mappingId },
        data:  { purchasePrice: item.purchasePrice / 10, lastPriceSyncAt: new Date() },
      });
      updatedFromHesaban++;
    }

    hasMore = result.hasMore;
    page++;
  }

  // ۲. قیمت همه‌ی نگاشت‌ها دوباره ساخته می‌شود: سایت همین حالا، بازارگاه‌ها
  // گروهی از صف (یک درخواست برای هر ۵۰ محصول، با تکرار خودکار شکست‌ها).
  // جهش‌های بزرگ نگه داشته می‌شوند تا در «مغایرت قیمت» تأیید شوند.
  const r = await repriceMappings("all", { guard: true, reason: "دریافت قیمت خرید از حسابداری" });

  await writeLog({
    jobId,
    platformCode:  accountingPlatformCode,
    operationType: "SYNC_ALL_PRICE",
    direction:     "INBOUND",
    entityType:    "PRICE",
    status:        "SUCCESS",
    responseData:  { updatedFromHesaban, mappings: r.mappings, shopUpdated: r.shopUpdated, queued: r.queued, held: r.held.length },
  }).catch(() => {});

  return { updatedFromHesaban, pushedMappings: r.mappings };
}
// ── اجرای بازه‌ی تخفیف ────────────────────────────────────────────
// تپسی‌شاپ تاریخ شروع/پایان را نمی‌شناسد و فقط «قیمت نهایی» می‌گیرد، پس باز و
// بسته شدن بازه را باید خودمان با یک ارسال قیمت به او بفهمانیم. برای اسنپ‌شاپ
// هم بی‌ضرر است: همان تخفیف با همان تاریخ‌ها دوباره ارسال می‌شود.
export async function applyDiscountWindowChanges(): Promise<PricePushResult> {
  const changes = await findDiscountWindowChanges();
  const totals = emptyResult();
  if (!changes.length) return totals;

  // یک نگاشت ممکن است روی چند پلتفرم همزمان تغییر وضعیت بدهد؛ pushMappingPrice
  // همه‌ی لینک‌هایش را با هم می‌فرستد، پس هر نگاشت فقط یک بار پردازش می‌شود.
  for (const mappingId of new Set(changes.map((c) => c.mappingId))) {
    const r = await pushPriceForMapping(mappingId).catch(() => emptyResult());
    totals.pushed  += r.pushed;
    totals.failed  += r.failed;
    totals.skipped += r.skipped;
  }

  await writeLog({
    platformCode:  changes[0].platformCode,
    operationType: "SYNC_ALL_PRICE",
    direction:     "OUTBOUND",
    entityType:    "PRICE",
    status:        totals.failed === 0 ? "SUCCESS" : totals.pushed === 0 ? "ERROR" : "PARTIAL",
    responseData:  {
      reason:  "تغییر وضعیت بازه‌ی تخفیف",
      opened:  changes.filter((c) => c.activeNow).length,
      closed:  changes.filter((c) => !c.activeNow).length,
      ...totals,
    },
  }).catch(() => {});

  return totals;
}

// ── حسابداری داخلی: قیمت خرید «از حسابداری» = آخرین بهای خرید کالا ──────
// docs/integrations/settings-and-guide.md — هر دو تومان‌اند (AccProductCost و
// IntegMapping.purchasePrice). فقط نگاشت‌هایی که منبعشان «از حسابداری» است و
// محصول سایتِ بی‌تنوع دارند؛ قیمت فقط برای ردیف‌های تغییرکرده ارسال می‌شود.
export async function syncPurchasePricesFromInternal(): Promise<{ updated: number } & RepriceSummary> {
  const links = await prisma.integMappingLink.findMany({
    where: { platformCode: "shop", isActive: true, mapping: { isActive: true, purchasePriceSource: "HESABAN" } },
    select: { externalId: true, mapping: { select: { id: true, purchasePrice: true } } },
  });
  const costs = links.length
    ? await prisma.accProductCost.findMany({
        where: { productId: { in: links.map((l) => l.externalId) } },
        select: { productId: true, lastCost: true, avgCost: true },
      })
    : [];
  const costMap = new Map(costs.map((c) => [c.productId, Number(c.lastCost > 0n ? c.lastCost : c.avgCost)]));

  const changed: string[] = [];
  for (const l of links) {
    const cost = costMap.get(l.externalId);
    if (!cost || cost <= 0 || cost === l.mapping.purchasePrice) continue;
    await prisma.integMapping.update({ where: { id: l.mapping.id }, data: { purchasePrice: cost, lastPriceSyncAt: new Date() } });
    changed.push(l.mapping.id);
  }
  const r = changed.length
    ? await repriceMappings(changed, { guard: true, reason: "بهای خرید تازه از حسابداری" })
    : emptySummary();
  return { updated: changed.length, ...summarize(r) };
}

// ═══════════════════════════════════════════════════════════════════
// قیمت‌گذاری دوباره‌ی گروهی — docs/integrations/price-sync.md
//
// یک مسیر برای همه‌ی «قیمت چند محصول باید دوباره ساخته شود»: ذخیره‌ی قانون،
// بهای خرید تازه، افزایش گروهی، یکسان‌سازی از صفحه‌ی مغایرت.
//   سایت ← همین حالا (فقط نوشتن در دیتابیس)
//   هر بازارگاه ← یک job در صف با همه‌ی نگاشت‌ها؛ آداپتور گروهی می‌فرستد
//   (باسلام ۵۰ محصول در یک درخواست) و شکست‌ها با فاصله دوباره صف می‌شوند.
// ارسال تکی پشت‌سرهم، باسلام را بعد از حدود ۱۴ درخواست به «درخواست بیش از
// حد» می‌انداخت و هیچ چیز دوباره تلاش نمی‌کرد.
// ═══════════════════════════════════════════════════════════════════

export interface HeldPrice {
  mappingId:    string;
  platformCode: string;
  current:      number;
  next:         number;
}

export interface RepriceResult {
  mappings:    number;
  shopUpdated: number;
  /** تعداد محصول صف‌شده برای هر بازارگاه */
  queued:      Record<string, number>;
  /** جهش‌هایی که ارسال خودکار نشدند */
  held:        HeldPrice[];
  /** نگاشت‌هایی که قانون قیمت منطبق ندارند */
  noRule:      number;
}

export interface RepriceSummary { pushed: number; queued: number; held: number; failed: number; skipped: number }

function emptySummary(): RepriceResult {
  return { mappings: 0, shopUpdated: 0, queued: {}, held: [], noRule: 0 };
}

export function summarize(r: RepriceResult): RepriceSummary {
  const queued = Object.values(r.queued).reduce((a, b) => a + b, 0);
  return { pushed: r.shopUpdated, queued, held: r.held.length, failed: 0, skipped: r.noRule };
}

/** درصد جهشی که ارسال خودکار را نگه می‌دارد (۰ = خاموش) */
export async function getPriceJumpPercent(): Promise<number> {
  const s = await prisma.integSettings.findUnique({ where: { id: "singleton" }, select: { priceJumpPercent: true } });
  return s?.priceJumpPercent ?? 30;
}

export function isPriceJump(current: number | null | undefined, next: number, percent: number): boolean {
  if (!percent || !current || current <= 0) return false;
  return Math.abs(next - current) / current * 100 > percent;
}

const PRICE_RETRY_MAX = 6;
const PRICE_BATCH_MAX = 500;

/**
 * صف کردن ارسال قیمت چند نگاشت برای یک بازارگاه. اگر job منتظری برای همین
 * پلتفرم هست، نگاشت‌ها به همان اضافه می‌شوند تا دو ذخیره‌ی پشت‌سرهم دو موج
 * درخواست نسازند.
 */
export async function enqueuePlatformPrices(
  platformCode: string,
  mappingIds: string[],
  attempt = 0,
): Promise<void> {
  if (!mappingIds.length) return;
  const delayMs = attempt === 0 ? 0 : Math.min(attempt, 4) * 3 * 60_000;
  const scheduledAt = new Date(Date.now() + delayMs);

  const pending = await prisma.integJob.findFirst({
    where: { platformCode, type: "SYNC_PRICE", status: "PENDING", payload: { path: ["kind"], equals: "MAPPINGS" } },
    orderBy: { scheduledAt: "asc" },
  });
  if (pending) {
    const p = pending.payload as { mappingIds?: string[]; attempt?: number };
    const merged = [...new Set([...(p.mappingIds ?? []), ...mappingIds])];
    if (merged.length <= PRICE_BATCH_MAX) {
      await prisma.integJob.update({
        where: { id: pending.id },
        data: {
          payload: { kind: "MAPPINGS", mappingIds: merged, attempt: Math.min(p.attempt ?? 0, attempt) },
          // تلاش دوباره نباید ارسال تازه را عقب بیندازد
          scheduledAt: pending.scheduledAt < scheduledAt ? pending.scheduledAt : scheduledAt,
        },
      });
      return;
    }
  }
  await enqueue({
    type:         "SYNC_PRICE",
    platformCode,
    payload:      { kind: "MAPPINGS", mappingIds, attempt },
    priority:     2,
    delayMs,
    maxAttempts:  1, // تکرار را خود همین مسیر با فهرست شکست‌خورده‌ها می‌سازد
  });
}

type ShopProductLite = { id: string; categoryId: string; brandId: string | null; price: bigint };

/**
 * قیمت چند نگاشت را از قوانین دوباره می‌سازد. `guard` جهش‌های بزرگ را نگه
 * می‌دارد (ارسال خودکار)؛ ارسال‌هایی که کاربر خودش تأیید کرده بدون آن صدا بزنند.
 */
export async function repriceMappings(
  ids: string[] | "all",
  opts: { guard: boolean; reason: string; platforms?: string[] },
): Promise<RepriceResult> {
  const out = emptySummary();
  const mappings = await prisma.integMapping.findMany({
    where: {
      isActive: true, syncPriceEnabled: true, purchasePrice: { not: null },
      ...(ids === "all" ? {} : { id: { in: ids } }),
    },
    select: {
      id: true, purchasePrice: true, stock: true,
      links: { where: { isActive: true }, select: { platformCode: true, externalId: true } },
    },
  });
  out.mappings = mappings.length;
  if (!mappings.length) return out;

  const [rules, platforms, jumpPercent] = await Promise.all([
    loadActiveRules(),
    prisma.integPlatform.findMany({ select: { code: true, type: true, isActive: true } }),
    opts.guard ? getPriceJumpPercent() : Promise.resolve(0),
  ]);
  const platformMap = new Map(platforms.map((p) => [p.code, p]));

  const shopIds = mappings.flatMap((m) => m.links.filter((l) => l.platformCode === "shop").map((l) => l.externalId));
  const shopProducts: ShopProductLite[] = shopIds.length
    ? await prisma.product.findMany({ where: { id: { in: shopIds } }, select: { id: true, categoryId: true, brandId: true, price: true } })
    : [];
  const shopMap = new Map(shopProducts.map((p) => [p.id, p]));

  // قیمت فعلی بازارگاه‌ها برای نگهبان جهش — همان کشی که «دریافت محصولات» و هر ارسال موفق تازه می‌کنند
  const cache = new Map<string, number>();
  if (jumpPercent) {
    const mk = mappings.flatMap((m) => m.links.filter((l) => l.platformCode !== "shop"));
    if (mk.length) {
      const rows = await prisma.integPlatformProduct.findMany({
        where: { OR: [...groupBy(mk, (l) => l.platformCode)].map(([code, ls]) => ({ platformCode: code, platformProductId: { in: ls.map((l) => l.externalId) } })) },
        select: { platformCode: true, platformProductId: true, price: true, originalPrice: true },
      });
      for (const r of rows) cache.set(`${r.platformCode}:${r.platformProductId}`, r.originalPrice ?? r.price ?? 0);
    }
  }

  const byPlatform = new Map<string, string[]>();
  for (const m of mappings) {
    const shopLink = m.links.find((l) => l.platformCode === "shop");
    const shopProduct = shopLink ? shopMap.get(shopLink.externalId) ?? null : null;
    let noRule = false;
    for (const link of m.links) {
      if (opts.platforms && !opts.platforms.includes(link.platformCode)) continue;
      const platform = platformMap.get(link.platformCode);
      if (platform?.type === "ACCOUNTING") continue;
      if (link.platformCode !== "shop" && (!platform || !platform.isActive)) continue;

      const rule = pickRule(rules, link.platformCode, shopProduct);
      if (!rule) { noRule = true; continue; }
      const price = calculatePrice(rule, m.purchasePrice!, m.stock);

      if (link.platformCode === "shop") {
        const current = shopProduct ? Number(shopProduct.price) : null;
        if (current === price) continue;
        if (isPriceJump(current, price, jumpPercent)) {
          out.held.push({ mappingId: m.id, platformCode: "shop", current: current!, next: price });
          continue;
        }
        await prisma.product.update({ where: { id: link.externalId }, data: { price: BigInt(price) } }).catch(() => {});
        out.shopUpdated++;
        continue;
      }

      const current = cache.get(`${link.platformCode}:${link.externalId}`);
      if (isPriceJump(current, price, jumpPercent)) {
        out.held.push({ mappingId: m.id, platformCode: link.platformCode, current: current!, next: price });
        continue;
      }
      const list = byPlatform.get(link.platformCode) ?? [];
      list.push(m.id);
      byPlatform.set(link.platformCode, list);
    }
    if (noRule) out.noRule++;
  }

  for (const [code, list] of byPlatform) {
    for (let i = 0; i < list.length; i += PRICE_BATCH_MAX) {
      await enqueuePlatformPrices(code, list.slice(i, i + PRICE_BATCH_MAX), 0);
    }
    out.queued[code] = list.length;
  }

  // گزارش فقط برای بازارگاه‌ها (لاگ به پلتفرم ثبت‌شده بسته است و «سایت» ردیف پلتفرم ندارد)؛
  // جهش‌های سایت در صفحه‌ی «مغایرت قیمت» دیده می‌شوند
  for (const [code, held] of groupBy(out.held.filter((h) => h.platformCode !== "shop"), (h) => h.platformCode)) {
    await writeLog({
      platformCode:  code,
      operationType: "SYNC_ALL_PRICE",
      direction:     "OUTBOUND",
      entityType:    "PRICE",
      status:        "PARTIAL",
      errorMessage:  `${held.length} قیمت بیش از ${jumpPercent}٪ تغییر می‌کرد و ارسال نشد — در «مغایرت قیمت» بررسی و تأیید کنید`,
      responseData:  { reason: opts.reason, held: held.slice(0, 50) },
    }).catch(() => {});
  }
  return out;
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) { const k = key(it); m.set(k, [...(m.get(k) ?? []), it]); }
  return m;
}

/**
 * اجرای job صف‌شده‌ی `SYNC_PRICE` با `kind: "MAPPINGS"` — قیمت همین لحظه دوباره
 * حساب می‌شود (نه عددی که موقع صف کردن بود) و یکجا به آداپتور می‌رود.
 */
export async function pushPlatformPricesJob(
  jobId: string,
  platformCode: string,
  payload: { mappingIds?: string[]; attempt?: number },
  credentials: Record<string, string>,
  connection: { syncPriceEnabled: boolean },
): Promise<PricePushResult> {
  const tally = emptyResult();
  const mappingIds = payload.mappingIds ?? [];
  const attempt = payload.attempt ?? 0;
  if (!mappingIds.length) return tally;

  const adapter = getAdapter(platformCode);
  if (!adapter?.updatePrice) return tally;
  if (!connection.syncPriceEnabled) {
    await writeLog({
      jobId, platformCode, operationType: "SYNC_PRICE", direction: "OUTBOUND", entityType: "PRICE", status: "ERROR",
      errorMessage: "همگام‌سازی قیمت برای این اتصال غیرفعال است — از صفحه اتصالات فعال کنید",
    }).catch(() => {});
    return { ...tally, failed: mappingIds.length };
  }

  const mappings = await prisma.integMapping.findMany({
    where: { id: { in: mappingIds }, isActive: true, syncPriceEnabled: true, purchasePrice: { not: null } },
    select: { id: true, purchasePrice: true, stock: true, links: { where: { isActive: true }, select: { platformCode: true, externalId: true } } },
  });
  const rules = await loadActiveRules();
  const shopIds = mappings.flatMap((m) => m.links.filter((l) => l.platformCode === "shop").map((l) => l.externalId));
  const shopMap = new Map((shopIds.length
    ? await prisma.product.findMany({ where: { id: { in: shopIds } }, select: { id: true, categoryId: true, brandId: true } })
    : []).map((p) => [p.id, p]));

  const targets: { mappingId: string; externalId: string; price: number }[] = [];
  for (const m of mappings) {
    const link = m.links.find((l) => l.platformCode === platformCode);
    if (!link) continue;
    const shopLink = m.links.find((l) => l.platformCode === "shop");
    const rule = pickRule(rules, platformCode, shopLink ? shopMap.get(shopLink.externalId) ?? null : null);
    if (!rule) { tally.skipped++; continue; }
    targets.push({ mappingId: m.id, externalId: link.externalId, price: calculatePrice(rule, m.purchasePrice!, m.stock) });
  }
  if (!targets.length) return tally;

  const discounts = await resolveDiscountsForPush(platformCode, targets.map((t) => t.externalId));
  const updates: PriceUpdate[] = [];
  const byExternal = new Map<string, { mappingId: string; price: number; discount: PriceUpdate["discount"] }>();
  for (const t of targets) {
    const d = discounts.has(t.externalId) ? discounts.get(t.externalId)! : "UNKNOWN";
    if (d === "UNKNOWN") {
      await writeLog({
        jobId, platformCode, operationType: "SYNC_PRICE", direction: "OUTBOUND", entityType: "PRICE", entityId: t.externalId, status: "ERROR",
        errorMessage: "وضعیت تخفیف این محصول نامشخص است — یا «دریافت محصولات» را اجرا کنید یا از صفحه‌ی تخفیف‌ها مدیریت پنل را روشن کنید",
      }).catch(() => {});
      tally.failed++;
      continue;
    }
    const { original, effective } = applyDiscount(t.price, d);
    updates.push({ platformProductId: t.externalId, price: original, salePrice: effective, discount: d });
    byExternal.set(t.externalId, { mappingId: t.mappingId, price: original, discount: d });
  }
  if (!updates.length) return tally;

  const start = Date.now();
  let success: string[] = [];
  let failed: { id: string; error: string }[] = [];
  try {
    const r = await adapter.updatePrice(credentials, updates);
    success = r.success;
    failed = r.failed;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    failed = updates.map((u) => ({ id: u.platformProductId, error }));
  }
  const durationMs = Date.now() - start;

  const now = new Date();
  for (const id of success) {
    const u = byExternal.get(id);
    if (!u) continue;
    await recordPushedPrice(platformCode, id, u.price, u.discount).catch(() => {});
    await recordDiscountPush(platformCode, id).catch(() => {});
    await writeLog({
      jobId, platformCode, operationType: "SYNC_PRICE", direction: "OUTBOUND", entityType: "PRICE", entityId: id, status: "SUCCESS",
      responseData: { price: u.price, batch: updates.length }, durationMs,
    }).catch(() => {});
    tally.pushed++;
  }
  const retryIds: string[] = [];
  for (const f of failed) {
    await recordDiscountPush(platformCode, f.id, f.error).catch(() => {});
    await writeLog({
      jobId, platformCode, operationType: "SYNC_PRICE", direction: "OUTBOUND", entityType: "PRICE", entityId: f.id, status: "ERROR",
      errorMessage: attempt + 1 < PRICE_RETRY_MAX ? `${f.error} — دوباره فرستاده می‌شود` : f.error, durationMs,
    }).catch(() => {});
    const u = byExternal.get(f.id);
    if (u) retryIds.push(u.mappingId);
    tally.failed++;
  }
  if (success.length) {
    await prisma.integMapping.updateMany({
      where: { id: { in: success.map((id) => byExternal.get(id)?.mappingId).filter((x): x is string => !!x) } },
      data:  { lastPriceSyncAt: now },
    }).catch(() => {});
  }
  if (retryIds.length && attempt + 1 < PRICE_RETRY_MAX) {
    await enqueuePlatformPrices(platformCode, retryIds, attempt + 1);
  }
  return tally;
}
