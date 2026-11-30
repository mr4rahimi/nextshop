import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma, type IntegOrderStatus } from "@prisma/client";
import { serialize } from "@/lib/serialize";
import { processPendingInvoices } from "@/lib/integration/core/invoicing";
import { getAccMode } from "@/lib/accounting/settings";
import { emitAccEvent } from "@/lib/accounting/events";
import { dispatchAccEvents, retryAccEvents } from "@/lib/accounting/dispatcher";
import { integSaleKey } from "@/lib/accounting/invoices/channel";

export const dynamic = "force-dynamic";

const VALID_STATUS: IntegOrderStatus[] = ["PENDING", "NEEDS_MAPPING", "INVOICED", "CANCELLED"];

// GET /api/integration/orders?status=NEEDS_MAPPING&platform=basalam&q=...&take=100
export async function GET(req: NextRequest) {
  const sp       = req.nextUrl.searchParams;
  const status   = sp.get("status");
  const platform = sp.get("platform");
  const q        = sp.get("q")?.trim();
  const take     = Math.min(Number(sp.get("take")) || 100, 300);

  // حسابداری داخلی: فاکتور هر ردیف در خود پنل ثبت می‌شود و وضعیت ردیف از فاکتور
  // و رویداد مالی‌اش خوانده می‌شود (status خود ردیف فقط مسیر حسابان را نشان می‌دهد)
  if ((await getAccMode()) === "INTERNAL") return internalList(status, platform, q, take);

  const where: Prisma.IntegOrderWhereInput = {};
  if (status && VALID_STATUS.includes(status as IntegOrderStatus)) {
    where.status = status as IntegOrderStatus;
  }
  if (platform) where.platformCode = platform;
  if (q) {
    where.OR = [
      { productTitle:    { contains: q, mode: "insensitive" } },
      { customerName:    { contains: q, mode: "insensitive" } },
      { customerPhone:   { contains: q } },
      { platformOrderNo: { contains: q } },
      { platformOrderId: { contains: q } },
    ];
  }

  const [rows, counts, hesaban] = await Promise.all([
    prisma.integOrder.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      include: {
        mapping: {
          select: { id: true, links: { select: { platformCode: true, externalId: true, externalTitle: true } } },
        },
      },
    }),
    prisma.integOrder.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.integConnection.findFirst({
      where:  { platformCode: "hesaban", platform: { isActive: true } },
      select: { config: true },
    }),
  ]);

  // تنظیمات فاکتور را هم می‌فرستیم تا صفحه بتواند ردیف‌هایی که خودکار فاکتور
  // نمی‌شوند (قدیمی‌تر از تاریخ فعال‌سازی) را از بقیه‌ی PENDINGها تفکیک کند
  const cfg = (hesaban?.config ?? {}) as {
    autoInvoiceEnabled?: boolean;
    autoInvoiceSince?: string;
    invoiceMode?: string;
  };

  return NextResponse.json(
    serialize({
      rows,
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      // حسابان خاموش (یا وصل‌نشده) = بی‌حسابداری؛ هشدار و پیوند حسابان نمی‌آید
      accounting: hesaban ? "hesaban" : "none",
      invoiceSettings: {
        enabled: !!cfg.autoInvoiceEnabled,
        mode:    cfg.invoiceMode === "MANUAL" ? "MANUAL" : "AUTO",
        since:   cfg.autoInvoiceSince ?? null,
      },
    }),
  );
}

// ─── حالت حسابداری داخلی ────────────────────────────────────────────────
// وضعیت مؤثر: لغو ← فاکتور صادرشده ← «نیازمند نگاشت» (بی‌نگاشت یا رویداد مسدود/ناموفق) ← در صف
const EFFECTIVE = Prisma.sql`CASE
  WHEN o.status = 'CANCELLED' THEN 'CANCELLED'
  WHEN i.id IS NOT NULL THEN 'INVOICED'
  WHEN o.status = 'NEEDS_MAPPING' OR e.status IN ('BLOCKED', 'FAILED') THEN 'NEEDS_MAPPING'
  ELSE 'PENDING' END`;
const JOINS = Prisma.sql`FROM "IntegOrder" o
  LEFT JOIN "AccInvoice" i ON i."sourceKey" = 'integ:' || o.id || ':sale' AND i.status = 'ISSUED'
  LEFT JOIN "AccEvent"   e ON e."dedupeKey" = 'integ:' || o.id || ':sale'`;

async function internalList(status: string | null, platform: string | null, q: string | undefined, take: number) {
  // ردیف‌های «shop» فقط برای فاکتور حسابان‌اند؛ فروش سایت از خود سفارش فاکتور می‌شود
  const conds: Prisma.Sql[] = [Prisma.sql`o."platformCode" <> 'shop'`];
  if (platform) conds.push(Prisma.sql`o."platformCode" = ${platform}`);
  if (q) {
    const like = `%${q}%`;
    conds.push(Prisma.sql`(o."productTitle" ILIKE ${like} OR o."customerName" ILIKE ${like} OR o."customerPhone" LIKE ${like}
      OR o."platformOrderNo" LIKE ${like} OR o."platformOrderId" LIKE ${like})`);
  }
  const where = Prisma.join(conds, " AND ");
  const statusCond = status && VALID_STATUS.includes(status as IntegOrderStatus)
    ? Prisma.sql`AND ${EFFECTIVE} = ${status}` : Prisma.empty;

  const [hits, counts] = await Promise.all([
    prisma.$queryRaw<{ id: string; st: string; invId: string | null; invNo: number | null; err: string | null }[]>`
      SELECT o.id, ${EFFECTIVE} AS st, i.id AS "invId", i.number AS "invNo", e."lastError" AS err
      ${JOINS} WHERE ${where} ${statusCond}
      ORDER BY o."createdAt" DESC LIMIT ${take}`,
    prisma.$queryRaw<{ st: string; n: bigint }[]>`
      SELECT ${EFFECTIVE} AS st, COUNT(*) AS n ${JOINS} WHERE o."platformCode" <> 'shop' GROUP BY 1`,
  ]);

  const byId = new Map(hits.map((h) => [h.id, h]));
  const rows = await prisma.integOrder.findMany({
    where:   { id: { in: hits.map((h) => h.id) } },
    orderBy: { createdAt: "desc" },
    include: {
      mapping: { select: { id: true, links: { select: { platformCode: true, externalId: true, externalTitle: true } } } },
    },
  });

  return NextResponse.json(
    serialize({
      accounting: "internal",
      rows: rows.map((r) => {
        const h = byId.get(r.id)!;
        return {
          ...r,
          status: h.st,
          blockedReason: h.st === "NEEDS_MAPPING" ? (h.err ?? r.blockedReason) : r.blockedReason,
          accInvoice: h.invId ? { id: h.invId, number: h.invNo } : null,
        };
      }),
      counts: Object.fromEntries(counts.map((c) => [c.st, Number(c.n)])),
      invoiceSettings: null,
    }),
  );
}

/** ثبت فاکتور داخلی برای ردیف‌های انتخاب‌شده: رویداد فروش ساخته یا دوباره به صف برمی‌گردد و همین حالا اجرا می‌شود */
async function internalInvoice(ids: string[]) {
  const rows = await prisma.integOrder.findMany({
    where:  { id: { in: ids }, status: { in: ["PENDING", "NEEDS_MAPPING"] }, platformCode: { not: "shop" } },
    select: { id: true },
  });
  if (!rows.length) return NextResponse.json({ message: "ردیف قابل فاکتوری انتخاب نشد" });

  for (const r of rows) {
    await emitAccEvent({
      type: "SALE_ISSUED",
      aggregate: { type: "IntegOrder", id: r.id },
      dedupeKey: integSaleKey(r.id),
      payload: { integOrderId: r.id },
    });
  }
  const events = await prisma.accEvent.findMany({
    where:  { dedupeKey: { in: rows.map((r) => integSaleKey(r.id)) } },
    select: { id: true },
  });
  const eventIds = events.map((e) => e.id);
  await retryAccEvents(eventIds);
  await dispatchAccEvents(eventIds);

  const issued = await prisma.accInvoice.count({
    where: { sourceKey: { in: rows.map((r) => integSaleKey(r.id)) }, status: "ISSUED" },
  });
  const left = rows.length - issued;
  return NextResponse.json({
    message: left
      ? `${issued.toLocaleString("fa-IR")} قلم فاکتور دارد — ${left.toLocaleString("fa-IR")} قلم هنوز نه (دلیلش زیر نام محصول آمده؛ معمولاً نگاشت به محصول سایت)`
      : `${issued.toLocaleString("fa-IR")} قلم فاکتور دارد`,
  });
}

// PATCH /api/integration/orders — اقدام روی ردیف‌های سفارش
// action=retry   → ردیف NEEDS_MAPPING را دوباره PENDING می‌کند تا worker فاکتور بزند
// action=cancel  → ردیف را لغو می‌کند (دیگر فاکتور نمی‌خورد)
export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null) as { ids?: string[]; action?: string } | null;
  const ids    = body?.ids ?? [];
  const action = body?.action;

  if (!ids.length) return NextResponse.json({ error: "شناسه‌ای ارسال نشده" }, { status: 400 });

  const internal = (await getAccMode()) === "INTERNAL";
  if (internal && (action === "invoice" || action === "retry")) return internalInvoice(ids);

  if (action === "retry") {
    // فقط ردیف‌هایی که هنوز فاکتور نخورده‌اند؛ ردیف INVOICED نباید دوباره ارسال شود
    const rows = await prisma.integOrder.findMany({
      where:  {
        id: { in: ids },
        OR: [
          { status: { in: ["NEEDS_MAPPING", "CANCELLED"] } },
          { status: "PENDING", autoInvoice: false },
        ],
      },
      select: { id: true, mappingId: true, platformCode: true },
    });

    // بدون نگاشت، تلاش دوباره باز هم شکست می‌خورد — همان‌جا به کاربر گفته می‌شود
    const stillUnmapped: string[] = [];
    const ready: string[] = [];
    for (const r of rows) {
      if (!r.mappingId) { stillUnmapped.push(r.id); continue; }
      const hesabanLink = await prisma.integMappingLink.findUnique({
        where:  { mappingId_platformCode: { mappingId: r.mappingId, platformCode: "hesaban" } },
        select: { isActive: true },
      });
      if (hesabanLink?.isActive) ready.push(r.id);
      else stillUnmapped.push(r.id);
    }

    if (ready.length) {
      await prisma.integOrder.updateMany({
        where: { id: { in: ready } },
        // بازگرداندن صریح به صف یعنی ادمین فاکتور خودکار را می‌خواهد، حتی برای سفارش دیررسیده
        data:  { status: "PENDING", blockedReason: null, autoInvoice: true },
      });
    }

    return NextResponse.json({
      requeued: ready.length,
      blocked:  stillUnmapped.length,
      message: stillUnmapped.length
        ? `${ready.length} ردیف در صف فاکتور قرار گرفت — ${stillUnmapped.length} ردیف هنوز نگاشت حسابداری ندارد`
        : `${ready.length} ردیف در صف فاکتور قرار گرفت`,
    });
  }

  // ثبت فاکتور فوری برای ردیف‌های انتخاب‌شده — در هر دو حالت خودکار و دستی کار می‌کند
  if (action === "invoice") {
    const rows = await prisma.integOrder.findMany({
      where:  { id: { in: ids }, status: { in: ["PENDING", "NEEDS_MAPPING"] } },
      select: { id: true, mappingId: true },
    });

    const ready: string[] = [];
    const blocked: string[] = [];
    for (const r of rows) {
      if (!r.mappingId) { blocked.push(r.id); continue; }
      const hesabanLink = await prisma.integMappingLink.findUnique({
        where:  { mappingId_platformCode: { mappingId: r.mappingId, platformCode: "hesaban" } },
        select: { isActive: true },
      });
      if (hesabanLink?.isActive) ready.push(r.id); else blocked.push(r.id);
    }

    if (!ready.length) {
      return NextResponse.json({
        invoiced: 0,
        message: "هیچ‌کدام از ردیف‌های انتخاب‌شده نگاشت حسابداری فعال ندارند — اول محصول را نگاشت کنید",
      });
    }

    const result = await processPendingInvoices(ready);
    return NextResponse.json({
      invoiced: result.invoiced,
      message: result.skipped
        ? result.skipped
        : `${result.invoiced} قلم فاکتور شد` +
          (blocked.length ? ` — ${blocked.length} ردیف بدون نگاشت حسابداری کنار گذاشته شد` : ""),
    });
  }

  if (action === "cancel") {
    const targets = await prisma.integOrder.findMany({
      where:  { id: { in: ids }, status: { in: ["PENDING", "NEEDS_MAPPING"] } },
      select: { id: true },
    });
    const res = await prisma.integOrder.updateMany({
      where: { id: { in: targets.map((t) => t.id) } },
      data:  { status: "CANCELLED", blockedReason: "توسط ادمین لغو شد" },
    });
    // فاکتور داخلی صادرشده‌ی این ردیف‌ها هم باطل شود (همان مسیر لغو از خود بازارگاه)
    if (internal) {
      for (const t of targets) {
        await emitAccEvent({
          type: "SALE_VOIDED",
          aggregate: { type: "IntegOrder", id: t.id },
          dedupeKey: `integ:${t.id}:void`,
          payload: { integOrderId: t.id },
        });
      }
      await dispatchAccEvents().catch(() => null);
    }
    return NextResponse.json({ cancelled: res.count, message: `${res.count} ردیف لغو شد` });
  }

  return NextResponse.json({ error: "action نامعتبر است" }, { status: 400 });
}
