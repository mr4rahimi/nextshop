import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/serialize";
import { can, requirePermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { getAccSettings } from "@/lib/accounting/settings";
import { AccError, accErrorResponse } from "@/lib/accounting/errors";
import { readJson } from "@/lib/accounting/api";
import { parseDay } from "@/lib/accounting/dates";
import { formatJalali } from "@/lib/club/jalali";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEXT_FIELDS = [
  "sellerName", "sellerNationalId", "sellerEconomicCode", "sellerRegNo", "sellerPostalCode",
  "sellerAddress", "sellerPhone", "stampImage", "signatureImage", "invoiceFooterNote",
  "sellerBranchCode", "moadianSstid", "moadianShippingSstid",
] as const;

/** مودیان (webhesab-parity.md بخش ۳۰) — فقط رقم با طول ثابت */
const DIGIT_FIELDS: Partial<Record<(typeof TEXT_FIELDS)[number], { len: number[]; label: string }>> = {
  sellerBranchCode: { len: [4], label: "کد شعبه" },
  moadianSstid: { len: [13], label: "شناسه‌ی پیش‌فرض کالا" },
  moadianShippingSstid: { len: [13], label: "شناسه‌ی خدمت ارسال" },
};

/** تنظیمات عمومی حسابداری — مالیات، تاریخ قفل، سال جاری، اطلاعات فروشنده، صندوقِ ثبت خودکار */
export async function GET() {
  const guard = await requirePermission(["ACC_VIEW", "ACC_SETTINGS"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const [s, years] = await Promise.all([
    getAccSettings(),
    prisma.accFiscalYear.findMany({ orderBy: { startDate: "desc" }, include: { _count: { select: { vouchers: true } } } }),
  ]);
  return NextResponse.json(serialize({ settings: s, years, can: { settings: can(guard.access, "ACC_SETTINGS") } }));
}

export async function PATCH(req: Request) {
  const guard = await requirePermission("ACC_SETTINGS");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  try {
    const body = await readJson<Record<string, unknown>>(req);
    const before = await getAccSettings();
    const data: Prisma.AccSettingsUpdateInput = {};

    for (const k of TEXT_FIELDS) {
      if (!(k in body)) continue;
      let v = typeof body[k] === "string" && (body[k] as string).trim() ? (body[k] as string).trim() : null;
      const rule = DIGIT_FIELDS[k];
      if (v && rule) {
        v = v.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/\D/g, "");
        if (!rule.len.includes(v.length)) throw new AccError(`${rule.label} باید ${rule.len.join(" یا ")} رقم باشد`);
      }
      data[k] = v;
    }
    if ("vatRateBp" in body) {
      const v = Number(body.vatRateBp);
      if (!Number.isInteger(v) || v < 0 || v > 5000) throw new AccError("نرخ مالیات باید بین ۰ تا ۵۰ درصد باشد");
      data.vatRateBp = v;
    }
    if ("pricesIncludeVat" in body) data.pricesIncludeVat = !!body.pricesIncludeVat;
    if ("vatEnabled" in body) data.vatEnabled = !!body.vatEnabled;
    if ("serialRequired" in body) data.serialRequired = !!body.serialRequired;
    if ("returnWindowDays" in body) {
      const v = Number(String(body.returnWindowDays ?? "0").replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))) || 0);
      if (!Number.isInteger(v) || v < 0 || v > 365) throw new AccError("مهلت مرجوعی باید بین ۰ تا ۳۶۵ روز باشد");
      data.returnWindowDays = v;
    }
    // کنترل داخلی (webhesab-parity.md بخش ۳۴.۸)
    if ("approveManualVouchers" in body) data.approveManualVouchers = !!body.approveManualVouchers;
    if ("approveVoids" in body) data.approveVoids = !!body.approveVoids;
    const digits = (v: unknown) => String(v ?? "0").replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace("٫", ".");
    if ("posDiscountCapBp" in body) {
      const v = Number(digits(body.posDiscountCapBp) || 0);
      if (!Number.isInteger(v) || v < 0 || v > 10000) throw new AccError("سقف تخفیف باید بین ۰ تا ۱۰۰ درصد باشد");
      data.posDiscountCapBp = v;
    }
    if ("posClearingDays" in body) {
      const v = Number(digits(body.posClearingDays) || 0);
      if (!Number.isInteger(v) || v < 1 || v > 30) throw new AccError("مهلت واریز کارتخوان باید بین ۱ تا ۳۰ روز باشد");
      data.posClearingDays = v;
    }
    if ("currentYearId" in body) {
      const y = await prisma.accFiscalYear.findUnique({ where: { id: String(body.currentYearId) } });
      if (!y) throw new AccError("سال مالی پیدا نشد");
      data.currentYearId = y.id;
    }
    // ثبت خودکار: اقساط کارتابل و تسویه‌ی پورسانت روی کدام صندوق/بانک (فاز ۶)
    for (const k of ["installmentTreasuryId", "payoutTreasuryId"] as const) {
      if (!(k in body)) continue;
      const id = typeof body[k] === "string" && body[k] ? String(body[k]) : null;
      if (id) {
        const t = await prisma.accTreasury.findUnique({ where: { id } });
        if (!t?.isActive) throw new AccError("صندوق یا بانک انتخاب‌شده پیدا نشد یا غیرفعال است");
      }
      data[k] = id;
    }
    if ("lockDate" in body) {
      const d = body.lockDate ? parseDay(body.lockDate) : null;
      if (body.lockDate && !d) throw new AccError("تاریخ قفل نامعتبر است");
      data.lockDate = d;
    }

    await prisma.accSettings.update({ where: { id: "singleton" }, data });

    if ("approveManualVouchers" in body || "approveVoids" in body || "posDiscountCapBp" in body) {
      const after = await getAccSettings();
      await logActivity({
        action: "UPDATE",
        entity: "SETTINGS",
        entityId: "accounting",
        entityTitle: "کنترل داخلی",
        summary: `کنترل داخلی: تأیید سند دستی ${after.approveManualVouchers ? "روشن" : "خاموش"}، تأیید ابطال ${after.approveVoids ? "روشن" : "خاموش"}، سقف تخفیف صندوق ${after.posDiscountCapBp ? `${after.posDiscountCapBp / 100}٪` : "خاموش"}`,
      });
    }
    if ("lockDate" in body && (before.lockDate?.getTime() ?? null) !== ((data.lockDate as Date | null)?.getTime() ?? null)) {
      await logActivity({
        action: "UPDATE",
        entity: "SETTINGS",
        entityId: "accounting",
        entityTitle: "تاریخ قفل دفاتر",
        summary: `تاریخ قفل دفاتر: ${before.lockDate ? formatJalali(before.lockDate) : "ندارد"} ← ${data.lockDate ? formatJalali(data.lockDate as Date) : "ندارد"}`,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accErrorResponse(e, "[acc-settings]");
  }
}
