import { prisma } from "@/lib/prisma";
import type { IntegJob } from "@prisma/client";
import type { BaseAdapter } from "@/lib/integration/adapters/base.adapter";
import type { IntegProductInfo } from "@/lib/integration/types";
import { writeLog } from "./log";
import { getAdapter } from "./adapter-registry";
import { decryptCredentials } from "./crypto";
import { runAutoMatch } from "./mapping";
import { resyncPricesFromAccounting, applyDiscountWindowChanges, pushPlatformPricesJob, syncPurchasePricesFromInternal } from "./pricing";

import { resyncStockFromAccounting } from "./inventory";
import { fetchAndProcessOrders } from "./orders";
import { fetchAndStoreChats, sendPendingMessage } from "./chat";
import { enqueue } from "./queue";
import { processPendingInvoices } from "./invoicing";
import { dispatchAccEvents } from "@/lib/accounting/dispatcher";
import { recordPushedPrice, recordPushedStock } from "./snapshot";
import { runCreateProduct } from "./create-product";
import { normalizeCreateSettings } from "./variant-links";
import { getHiddenSections, getStockSource } from "./config";
import type { BasalamAdapter } from "@/lib/integration/adapters/marketplace/basalam.adapter";

/** آیا این پلتفرم محصول تنوع‌دار نگاشت‌شده دارد؟ (meta.variants روی لینک) */
async function hasVariantLinks(platformCode: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*)::bigint AS n FROM "IntegMappingLink"
    WHERE "platformCode" = ${platformCode} AND "isActive" = true AND meta -> 'variants' IS NOT NULL
  `;
  return Number(rows[0]?.n ?? 0) > 0;
}

// ── jobهای زمان‌بندی‌شده خودکار (خودترمیم) ─────────────────────────
// - هر مارکت‌پلیس متصل که fetchOrders دارد: حلقه FETCH_ORDERS همیشه زنده می‌ماند
// - حسابداری متصل: هر syncIntervalMin دقیقه یک SYNC_ALL_STOCK خودکار
// کش محصولات هر بازارگاه حداکثر این‌قدر کهنه می‌ماند. منبع حقیقتِ تخفیف دیگر
// کش نیست (به docs/integrations/discounts.md نگاه کنید)، ولی قیمت پایه‌ی اسنپ‌شاپ
// و تخفیف لینک‌های «آزاد» همچنان از همین‌جا می‌آیند.
const PRODUCT_REFRESH_MS = 6 * 60 * 60_000;

/** فاصله‌ی دو دور ارسال «موجودی‌های تغییرکرده» وقتی موجودی سایت مرجع است */
const CHANGED_STOCK_MS = 10 * 60_000;

/** فاصله دو دور کشیدن گفت‌وگوها. */
const CHAT_POLL_MS = 5 * 60_000;

/** بیشترین فاصله دو دور دریافت سفارش (دقیقه) — مستقل از syncIntervalMin اتصال. */
const ORDERS_POLL_MAX_MIN = 30;

async function ensureScheduledJobs(): Promise<void> {
  // سرویسی که در «یکپارچه‌سازی ← تنظیمات» خاموش شده کار زمان‌بندی‌شده نمی‌گیرد
  const connections = await prisma.integConnection.findMany({
    where:   { status: { in: ["CONNECTED", "SYNCING"] }, platform: { isActive: true } },
    include: { platform: { select: { type: true } } },
  });
  const chatsOff = (await getHiddenSections().catch(() => new Set<string>())).has("messages");
  // حسابداری داخلی یا بی‌حسابداری: موجودی سایت مرجع است و هیچ دور خودکاری آن را
  // به بازارگاه نمی‌برد (فاکتور خرید، انبارگردانی، ویرایش محصول) — دور «فقط تغییرها»
  const siteIsSource = (await getStockSource().catch(() => "hesaban" as const)) !== "hesaban";

  for (const conn of connections) {
    if (conn.platform.type === "MARKETPLACE") {
      // کش محصولات پلتفرم باید دوره‌ای تازه شود.
      //
      // پیش از این، FETCH_PRODUCTS فقط وقتی صف می‌شد که ردیفی با
      // discountSynced = false مانده باشد. بعد از اولین دریافت موفق همه‌ی
      // ردیف‌ها true شدند و این شرط برای همیشه خاموش شد — کش روی مای‌مونتا
      // ۲۳ روز دست‌نخورده ماند در حالی که هزار سینک موجودی از رویش ارسال شد.
      const lastFetch = await prisma.integPlatformProduct.aggregate({
        where:  { platformCode: conn.platformCode },
        _max:   { lastFetchedAt: true },
      });
      const lastFetchedAt = lastFetch._max.lastFetchedAt?.getTime() ?? 0;
      if (Date.now() - lastFetchedAt >= PRODUCT_REFRESH_MS) {
        const pendingFetch = await prisma.integJob.findFirst({
          where:  { platformCode: conn.platformCode, type: "FETCH_PRODUCTS", status: { in: ["PENDING", "PROCESSING"] } },
          select: { id: true },
        });
        if (!pendingFetch) {
          await enqueue({ type: "FETCH_PRODUCTS", platformCode: conn.platformCode, payload: { page: 1 }, priority: 4 });
        }
      }

      const adapter = getAdapter(conn.platformCode);

      // حلقه گفت‌وگوها مستقل از حلقه سفارش‌هاست — پیام باید خیلی زودتر از
      // سفارش برسد، پس بازه‌اش جدا و ثابت است نه syncIntervalMin اتصال.
      if (adapter?.fetchChats && !chatsOff) {
        const pendingChat = await prisma.integJob.findFirst({
          where:  { platformCode: conn.platformCode, type: "FETCH_CHATS", status: { in: ["PENDING", "PROCESSING"] } },
          select: { id: true },
        });
        if (!pendingChat) {
          await enqueue({ type: "FETCH_CHATS", platformCode: conn.platformCode, payload: {}, priority: 3 });
        }
      }

      // تنوع‌های محصولاتی که از پنل ساخته شده‌اند — هر «بازه خودکار» اتصال
      if (adapter && "syncVariantProducts" in adapter && (conn.syncStockEnabled || conn.syncPriceEnabled)) {
        const settings = normalizeCreateSettings((conn.config as Record<string, unknown> | null)?.create);
        if (settings.autoSyncVariants) {
          const busy = await prisma.integJob.findFirst({
            where:  { platformCode: conn.platformCode, type: "SYNC_ALL_STOCK", status: { in: ["PENDING", "PROCESSING"] } },
            select: { id: true },
          });
          const last = busy ? null : await prisma.integJob.findFirst({
            where:   { platformCode: conn.platformCode, type: "SYNC_ALL_STOCK", status: "DONE", payload: { path: ["variantsOnly"], equals: true } },
            orderBy: { completedAt: "desc" },
            select:  { completedAt: true },
          });
          const due = !busy && Date.now() - (last?.completedAt?.getTime() ?? 0) >= conn.syncIntervalMin * 60_000;
          if (due && (await hasVariantLinks(conn.platformCode))) {
            await enqueue({ type: "SYNC_ALL_STOCK", platformCode: conn.platformCode, payload: { variantsOnly: true }, priority: 5 });
          }
        }
      }

      if (siteIsSource && conn.syncStockEnabled) {
        const pending = await prisma.integJob.findFirst({
          where:  { platformCode: conn.platformCode, type: "SYNC_ALL_STOCK", status: { in: ["PENDING", "PROCESSING"] } },
          select: { id: true },
        });
        const last = pending ? null : await prisma.integJob.findFirst({
          where:   { platformCode: conn.platformCode, type: "SYNC_ALL_STOCK", status: "DONE", payload: { path: ["changedOnly"], equals: true } },
          orderBy: { completedAt: "desc" },
          select:  { completedAt: true },
        });
        if (!pending && Date.now() - (last?.completedAt?.getTime() ?? 0) >= CHANGED_STOCK_MS) {
          await enqueue({ type: "SYNC_ALL_STOCK", platformCode: conn.platformCode, payload: { changedOnly: true }, priority: 5 });
        }
      }

      if (!adapter?.fetchOrders) continue;

      const existing = await prisma.integJob.findFirst({
        where:  { platformCode: conn.platformCode, type: "FETCH_ORDERS", status: { in: ["PENDING", "PROCESSING"] } },
        select: { id: true, status: true, scheduledAt: true },
      });
      if (!existing) {
        await enqueue({ type: "FETCH_ORDERS", platformCode: conn.platformCode, payload: {}, priority: 3 });
      } else if (
        existing.status === "PENDING" &&
        existing.scheduledAt.getTime() > Date.now() + ORDERS_POLL_MAX_MIN * 60_000
      ) {
        // jobی که پیش از سقف نیم‌ساعته با بازه‌ی روزانه زمان‌بندی شده، تا یک روز سفارش
        // تازه نمی‌آورد — جلو کشیده می‌شود
        await prisma.integJob.update({ where: { id: existing.id }, data: { scheduledAt: new Date() } });
      }
    }

    if (conn.platform.type === "ACCOUNTING") {
      const intervalMs = conn.syncIntervalMin * 60_000;
      const lastDone = await prisma.integJob.findFirst({
        where:   { platformCode: conn.platformCode, type: "SYNC_ALL_STOCK", status: "DONE" },
        orderBy: { completedAt: "desc" },
        select:  { completedAt: true },
      });
      const lastTimes = [conn.lastSyncAt, lastDone?.completedAt].filter(Boolean) as Date[];
      const lastRun = lastTimes.length ? Math.max(...lastTimes.map((d) => d.getTime())) : 0;
      if (Date.now() - lastRun < intervalMs) continue;

      const existing = await prisma.integJob.findFirst({
        where:  { platformCode: conn.platformCode, type: "SYNC_ALL_STOCK", status: { in: ["PENDING", "PROCESSING"] } },
        select: { id: true },
      });
      if (!existing) {
        await enqueue({ type: "SYNC_ALL_STOCK", platformCode: conn.platformCode, payload: {}, priority: 6 });
      }
    }
  }
}


// ── آزادسازی job‌های راکد ────────────────────────────────────────
// اگر پروسه وسط اجرای یک job ری‌استارت شود، آن job برای همیشه PROCESSING
// می‌ماند و چون ensureScheduledJobs وجود PROCESSING را «در حال اجرا» می‌بیند،
// دیگر هرگز job جدیدی از آن نوع صف نمی‌کند (سینک موجودی حسابداری یک ماه
// به همین دلیل مرده بود). هر job که بیش از این آستانه در PROCESSING مانده
// راکد فرض می‌شود و به صف برمی‌گردد.
const STALE_PROCESSING_MS = 30 * 60_000;

async function reclaimStaleJobs(): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_PROCESSING_MS);
  const stale = await prisma.integJob.findMany({
    where:  { status: "PROCESSING", startedAt: { lt: cutoff } },
    select: { id: true, type: true, platformCode: true, attempts: true, maxAttempts: true, startedAt: true },
  });
  if (!stale.length) return;

  for (const job of stale) {
    const stuckMin = job.startedAt
      ? Math.round((Date.now() - job.startedAt.getTime()) / 60_000)
      : 0;
    const message = `job پس از ${stuckMin} دقیقه در وضعیت PROCESSING راکد بود (احتمالاً ری‌استارت پروسه) — آزاد شد`;
    const exhausted = job.attempts >= job.maxAttempts;

    await prisma.integJob.update({
      where: { id: job.id },
      data: exhausted
        ? { status: "FAILED", lastError: message, completedAt: new Date() }
        : { status: "PENDING", lastError: message, scheduledAt: new Date(), startedAt: null },
    });

    await writeLog({
      jobId:         job.id,
      platformCode:  job.platformCode,
      operationType: job.type,
      direction:     "OUTBOUND",
      entityType:    "PRODUCT",
      status:        "ERROR",
      errorMessage:  message,
    }).catch(() => {});
  }
}

// ── بهای خرید از حسابداری داخلی ─────────────────────────────────────
// فاکتور خرید آخرین بهای کالا را عوض می‌کند؛ هر ۵ دقیقه نگاشت‌هایی که منبع
// قیمتشان «از حسابداری» است با آن هم‌راست و قیمتشان دوباره ساخته می‌شود.
// فقط ردیف‌های تغییرکرده؛ جهش بزرگ نگه داشته می‌شود.
const PURCHASE_SYNC_MS = 5 * 60_000;
let lastPurchaseSync = 0;

async function syncInternalPurchasePrices(): Promise<void> {
  if (Date.now() - lastPurchaseSync < PURCHASE_SYNC_MS) return;
  lastPurchaseSync = Date.now();
  if ((await getStockSource()) !== "internal") return;
  await syncPurchasePricesFromInternal();
}

// اجرای یک چرخه Worker — فراخوانی هر N ثانیه
export async function runWorkerCycle(maxJobs = 5): Promise<void> {
  // upsert: اگر رکورد تنظیمات وجود نداشت با مقادیر پیش‌فرض ساخته می‌شود
  const settings = await prisma.integSettings.upsert({
    where:  { id: "singleton" },
    update: {},
    create: { id: "singleton" },
  });
  if (!settings.workerEnabled) return;

  // job‌های راکد باید قبل از ensureScheduledJobs آزاد شوند، وگرنه همان چرخه
  // دوباره آن‌ها را «در حال اجرا» می‌بیند و job جدید صف نمی‌کند.
  await reclaimStaleJobs().catch((e: unknown) => console.error("[integ] reclaimStaleJobs:", e));

  // jobهای زمان‌بندی‌شده (polling سفارش باسلام + سینک دوره‌ای حسابداری) و فاکتورهای معوق
  await ensureScheduledJobs().catch((e: unknown) => console.error("[integ] ensureScheduledJobs:", e));

  // تخفیفی که بازه‌اش همین حالا باز یا بسته شده باید دوباره ارسال شود. تپسی‌شاپ
  // تاریخ را نمی‌شناسد و تا وقتی قیمت جدید نفرستیم، تخفیفِ تمام‌شده روی محصول
  // می‌ماند و تخفیفِ زمان‌بندی‌شده هرگز شروع نمی‌شود.
  await applyDiscountWindowChanges().catch((e: unknown) => console.error("[integ] بازه‌ی تخفیف:", e));

  // بهای خرید تازه از فاکتورهای خرید حسابداری داخلی، بدون زدن دکمه
  await syncInternalPurchasePrices().catch((e: unknown) => console.error("[integ] بهای خرید:", e));

  await processPendingInvoices().catch((e: unknown) => console.error("[integ-invoice] چرخه فاکتور ناموفق:", e));

  // صف رویداد مالی حسابداری داخلی — docs/plans/accounting.md بخش ۴.۲
  await dispatchAccEvents().catch((e: unknown) => console.error("[acc-dispatch] چرخه‌ی رویداد مالی ناموفق:", e));

  const concurrent = Math.min(maxJobs, settings.maxConcurrentJobs);

  // گرفتن job‌های pending به صورت atomic با FOR UPDATE SKIP LOCKED
  const jobs: IntegJob[] = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<IntegJob[]>`
      SELECT * FROM "IntegJob"
      WHERE status = 'PENDING' AND "scheduledAt" <= NOW()
        AND "platformCode" IN (SELECT code FROM "IntegPlatform" WHERE "isActive" = true)
      ORDER BY priority ASC, "scheduledAt" ASC
      LIMIT ${concurrent}
      FOR UPDATE SKIP LOCKED
    `;
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    await tx.integJob.updateMany({
      where: { id: { in: ids } },
      data:  { status: "PROCESSING", startedAt: new Date(), attempts: { increment: 1 } },
    });
    return rows;
  });

  if (!jobs.length) return;

  await Promise.allSettled(jobs.map((job) => executeJob(job)));
}

async function executeJob(job: IntegJob): Promise<void> {
  const start = Date.now();
  try {
    await dispatchJob(job);
    await prisma.integJob.update({
      where: { id: job.id },
      data:  { status: "DONE", completedAt: new Date() },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const newAttempts = job.attempts + 1; // attempts قبلاً increment شده

    if (newAttempts >= job.maxAttempts) {
      await prisma.integJob.update({
        where: { id: job.id },
        data:  { status: "FAILED", lastError: message, completedAt: new Date() },
      });
    } else {
      // exponential backoff: 1m، 4m، 9m ...
      const delayMs = Math.pow(newAttempts, 2) * 60_000;
      await prisma.integJob.update({
        where: { id: job.id },
        data: {
          status:      "PENDING",
          lastError:   message,
          scheduledAt: new Date(Date.now() + delayMs),
        },
      });
    }

    // خطایی که خود job با جزئیات (مثلاً شناسه‌ی محصول) ثبت کرده، دوباره لاگ نمی‌شود
    if ((err as { logged?: boolean } | null)?.logged) return;
    await writeLog({
      jobId:        job.id,
      platformCode: job.platformCode,
      operationType: job.type,
      direction:    "OUTBOUND",
      entityType:   "PRODUCT",
      status:       "ERROR",
      errorMessage: message,
      durationMs:   Date.now() - start,
    }).catch(() => {});
  }
}

/**
 * دور خودکار تنوع‌ها: موجودی (و اگر همگام‌سازی قیمت روشن است، قیمت) هر تنوعِ
 * محصولات ساخته‌شده از پنل — فقط مقدارهای تغییرکرده. docs/integrations/create-products.md
 */
async function syncVariantsJob(
  jobId: string,
  platformCode: string,
  adapter: BaseAdapter,
  credentials: Record<string, string>,
  connection: { syncStockEnabled: boolean; syncPriceEnabled: boolean },
): Promise<void> {
  const sync = (adapter as BaseAdapter & { syncVariantProducts?: BasalamAdapter["syncVariantProducts"] }).syncVariantProducts;
  if (!sync) return;
  const r = await sync.call(adapter, credentials, { stock: connection.syncStockEnabled, price: connection.syncPriceEnabled });
  if (!r.products) return;
  await writeLog({
    jobId,
    platformCode,
    operationType: "SYNC_ALL_STOCK",
    direction:     "OUTBOUND",
    entityType:    "STOCK",
    status:        r.failed.length === 0 ? "SUCCESS" : r.pushed > 0 ? "PARTIAL" : "ERROR",
    responseData:  { variantProducts: r.products, pushedVariations: r.pushed, failed: r.failed.length },
    errorMessage:  r.failed.length ? r.failed.slice(0, 3).map((f) => `${f.id}: ${f.error}`).join(" — ").slice(0, 900) : undefined,
  }).catch(() => {});
}

async function dispatchJob(job: IntegJob): Promise<void> {
  const adapter = getAdapter(job.platformCode);
  if (!adapter) throw new Error(`No adapter for platform: ${job.platformCode}`);

  const connection = await prisma.integConnection.findFirst({
    where: { platformCode: job.platformCode, status: { in: ["CONNECTED", "SYNCING"] } },
  });
  if (!connection) throw new Error(`No active connection for platform: ${job.platformCode}`);

  const credentials = decryptCredentials(connection.credentials);
  const payload = job.payload as Record<string, any>;

  switch (job.type) {
    case "TEST_CONNECTION": {
      await adapter.testConnection(credentials);
      break;
    }

    case "SYNC_STOCK": {
      const res = await adapter.updateStock(credentials, [{
        platformProductId: payload.platformProductId,
        stock:             payload.stock,
      }]);
      if (res.failed.length) throw new Error(res.failed[0].error);
      // snapshot باید با آنچه واقعاً روی پلتفرم نشست هم‌راست بماند
      await recordPushedStock(job.platformCode, payload.platformProductId, payload.stock)
        .catch(() => {});
      break;
    }

    case "SYNC_PRICE": {
      // ارسال گروهی چند نگاشت — قیمت همین لحظه از قوانین ساخته می‌شود و
      // شکست‌ها خودشان دوباره صف می‌شوند (docs/integrations/price-sync.md)
      if (payload.kind === "MAPPINGS") {
        await pushPlatformPricesJob(job.id, job.platformCode, payload, credentials, connection);
        break;
      }
      if (!adapter.updatePrice) throw new Error(`${job.platformCode} does not support price sync`);
      const res = await adapter.updatePrice(credentials, [{
        platformProductId: payload.platformProductId,
        price:             payload.price,
        salePrice:         payload.salePrice,
        // اگر job تخفیف نداشت، آداپتور خودش از snapshot پلتفرم می‌خواند
        discount:          payload.discount ?? undefined,
      }]);
      if (res.failed.length) throw new Error(res.failed[0].error);
      // بدون این، اولین سینک موجودیِ بعدی قیمت قدیمی را دوباره می‌فرستد
      await recordPushedPrice(
        job.platformCode,
        payload.platformProductId,
        payload.price,
        payload.discount ?? undefined,
      ).catch(() => {});
      break;
    }

    case "SYNC_ALL_STOCK": {
      if (payload.variantsOnly) {
        await syncVariantsJob(job.id, job.platformCode, adapter, credentials, connection);
        break;
      }
      await syncAllStock(job.id, job.platformCode, adapter, credentials, !!payload.changedOnly);
      break;
    }

    case "SYNC_ALL_PRICE": {
      await resyncPricesFromAccounting(job.id, job.platformCode);
      break;
    }

    case "FETCH_PRODUCTS": {
      await fetchAndMatch(job.id, job.platformCode, adapter, credentials);
      break;
    }

     case "FETCH_ORDERS": {
      await fetchAndProcessOrders(job.id, job.platformCode, adapter, credentials);
      // بازه‌ی همگام‌سازی اتصال (معمولاً یک روز) برای موجودی است؛ سفارش باید زودتر
      // در پنل دیده شود، پس دریافتش سقف ثابت دارد
      await enqueue({
        type:         "FETCH_ORDERS",
        platformCode: job.platformCode,
        payload:      {},
        priority:     3,
        delayMs:      Math.min(connection.syncIntervalMin, ORDERS_POLL_MAX_MIN) * 60_000,
      });
      break;
    }

    case "FETCH_CHATS": {
      await fetchAndStoreChats(job.id, job.platformCode, adapter, credentials);
      await enqueue({
        type:         "FETCH_CHATS",
        platformCode: job.platformCode,
        payload:      {},
        priority:     3,
        delayMs:      CHAT_POLL_MS,
      });
      break;
    }

    case "SEND_MESSAGE": {
      const { messageId } = job.payload as { messageId?: string };
      if (!messageId) throw new Error("SEND_MESSAGE بدون messageId");
      await sendPendingMessage(job.id, job.platformCode, adapter, credentials, messageId);
      break;
    }

    case "CREATE_PRODUCT": {
      await runCreateProduct(job.id, job.platformCode, adapter, credentials, payload);
      break;
    }

    default:
      throw new Error(`Unknown job type: ${job.type}`);
  }
}


async function syncAllStock(
  jobId: string,
  platformCode: string,
  adapter: BaseAdapter,
  credentials: Record<string, string>,
  changedOnly = false,
): Promise<void> {
  const platform = await prisma.integPlatform.findUnique({
    where: { code: platformCode },
  });

  if (platform?.type === "ACCOUNTING") {
    await resyncStockFromAccounting(jobId, platformCode);
  } else {
   
    const platformLinks = await prisma.integMappingLink.findMany({
      where:   { platformCode, isActive: true },
      include: { mapping: { include: { links: { where: { platformCode: "shop", isActive: true } } } } },
    });

    const pairs = platformLinks
      // نگاشتی که «مدیریت موجودی»اش خاموش است دست نمی‌خورد
      .filter((l) => l.mapping.isActive && l.mapping.syncStockEnabled)
      .map((l) => ({ platformProductId: l.externalId, shopProductId: l.mapping.links[0]?.externalId }))
      .filter((p): p is { platformProductId: string; shopProductId: string } => Boolean(p.shopProductId));

    if (!pairs.length && changedOnly) return; // دور خودکار؛ نبودِ نگاشت خطا نیست
    if (!pairs.length) {
      await writeLog({
        jobId,
        platformCode,
        operationType: "SYNC_ALL_STOCK",
        direction:     "OUTBOUND",
        entityType:    "STOCK",
        status:        "ERROR",
        errorMessage:  "هیچ محصول نگاشت‌شده‌ای با لینک فعال فروشگاه یافت نشد — این مسیر منسوخ شده؛ از صفحه «مدیریت موجودی» استفاده کنید",
      }).catch(() => {});
      return;
    }

    const shopProducts = await prisma.product.findMany({
      where:  { id: { in: pairs.map((p) => p.shopProductId) } },
      select: { id: true, stock: true },
    });
    const stockMap = new Map(shopProducts.map((p) => [p.id, p.stock]));

    // دور «فقط تغییرها»: آنچه با آخرین عدد ارسال‌شده/دریافت‌شده‌ی بازارگاه فرق دارد.
    // لینک تنوع‌دار (meta.variants) را دور تنوع‌ها می‌فرستد.
    if (changedOnly) {
      const variantLinked = new Set(
        platformLinks.filter((l) => (l.meta as Record<string, unknown> | null)?.variants).map((l) => l.externalId),
      );
      const snaps = await prisma.integPlatformProduct.findMany({
        where:  { platformCode, platformProductId: { in: pairs.map((p) => p.platformProductId) } },
        select: { platformProductId: true, stock: true },
      });
      const snap = new Map(snaps.map((x) => [x.platformProductId, x.stock]));
      const changed = pairs.filter((p) => {
        if (variantLinked.has(p.platformProductId)) return false;
        const want = Math.max(0, Math.floor(stockMap.get(p.shopProductId) ?? 0));
        const had = snap.get(p.platformProductId);
        return had == null || Math.floor(had) !== want;
      });
      if (!changed.length) return;
      pairs.splice(0, pairs.length, ...changed);
    }

    const result = await adapter.updateStock(
      credentials,
      pairs.map((p) => ({ platformProductId: p.platformProductId, stock: stockMap.get(p.shopProductId) ?? 0 })),
    );

    const sentStock = new Map(
      pairs.map((p) => [p.platformProductId, stockMap.get(p.shopProductId) ?? 0]),
    );
    for (const id of result.success) {
      await recordPushedStock(platformCode, id, sentStock.get(id) ?? 0).catch(() => {});
    }

    await writeLog({
      jobId,
      platformCode,
      operationType: "SYNC_ALL_STOCK",
      direction:     "OUTBOUND",
      entityType:    "STOCK",
      status:        result.failed.length === 0 ? "SUCCESS" : result.success.length > 0 ? "PARTIAL" : "ERROR",
      responseData:  { success: result.success.length, failed: result.failed.length },
    }).catch(() => {});
  }
}


async function fetchAndMatch(
  jobId: string,
  platformCode: string,
  adapter: BaseAdapter,
  credentials: Record<string, string>,
): Promise<void> {
  let page = 1;
  let totalFetched = 0;
  let autoMapped   = 0;
  let suggested    = 0;
  let hasMore      = true;

  const now = new Date();

  while (hasMore) {
    const result = await adapter.fetchProducts(credentials, page, 100);
    totalFetched += result.items.length;

    // ذخیره محصولات خام در IntegPlatformProduct
    for (const item of result.items) {
      await prisma.integPlatformProduct.upsert({
        where: {
          platformCode_platformProductId: {
            platformCode,
            platformProductId: item.platformId,
          },
        },
        update: {
          title:         item.title,
          sku:           item.sku ?? null,
          barcode:       item.barcode ?? null,
          stock:         item.stock ?? null,
          price:         item.salePrice ?? null,
          // تخفیف فعال پلتفرم — لازم است تا آپدیت بعدی قیمت آن را پاک نکند
          originalPrice:    item.originalPrice ?? null,
          discountPercent:  item.discountPercent ?? null,
          discountStartsAt: item.discountStartsAt ?? null,
          discountEndsAt:   item.discountEndsAt ?? null,
          discountStock:    item.discountStock ?? null,
          discountSynced:   true,
          purchasePrice: item.purchasePrice ?? null,
          unit:          item.unit ?? null,
          ...(item.publicRefs ? { rawData: { refs: item.publicRefs } } : {}),
          isEnabled:     true,
          lastFetchedAt: now,
          updatedAt:     now,
        },
        create: {
          platformCode,
          platformProductId: item.platformId,
          title:         item.title,
          sku:           item.sku ?? null,
          barcode:       item.barcode ?? null,
          stock:         item.stock ?? null,
          price:         item.salePrice ?? null,
          originalPrice:    item.originalPrice ?? null,
          discountPercent:  item.discountPercent ?? null,
          discountStartsAt: item.discountStartsAt ?? null,
          discountEndsAt:   item.discountEndsAt ?? null,
          discountStock:    item.discountStock ?? null,
          discountSynced:   true,
          purchasePrice: item.purchasePrice ?? null,
          unit:          item.unit ?? null,
          ...(item.publicRefs ? { rawData: { refs: item.publicRefs } } : {}),
          lastFetchedAt: now,
        },
      });
    }

    const matchResult = await runAutoMatch(platformCode, result.items);
    autoMapped += matchResult.autoMapped;
    suggested  += matchResult.suggested;

    hasMore = result.hasMore;
    page++;
  }

  // آپدیت lastSyncAt روی اتصال
  await prisma.integConnection.updateMany({
    where: { platformCode },
    data:  { lastSyncAt: new Date() },
  });

  await writeLog({
    jobId,
    platformCode,
    operationType: "FETCH_PRODUCTS",
    direction:     "INBOUND",
    entityType:    "PRODUCT",
    status:        "SUCCESS",
    responseData:  { totalFetched, autoMapped, suggested, pages: page - 1 },
  }).catch(() => {});
}