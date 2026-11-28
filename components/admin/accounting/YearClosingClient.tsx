"use client";

/**
 * ویزارد بستن سال مالی — docs/plans/accounting.md بخش ۱۷.
 * سه قدم روی یک صفحه: بررسی‌ها ← خلاصه‌ی آنچه ساخته می‌شود ← تأیید.
 * سال بسته: سندهای بستن + بازگشایی (با دلیل).
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, CircleX, Clock, Lock, LockOpen, MinusCircle, Undo2, Wand2 } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount, toLatinDigits } from "@/lib/accounting/money";
import AmountInput from "./AmountInput";
import { api, Badge, btn, Card, ErrorText, inputCls, Money, PageHeader, SectionTitle, Sheet } from "./ui";

interface Check {
  key: string;
  ok: boolean;
  level: "error" | "warning";
  title: string;
  detail?: string;
  href?: string;
}
interface Adjustment {
  key: string;
  title: string;
  status: "done" | "todo" | "wait" | "na";
  detail: string;
  auto?: string;
  href?: string;
  hrefLabel?: string;
  markable: boolean;
  mark?: { done: boolean; note?: string | null; by: string; at: string } | null;
  amount?: string;
  voucherIds?: string[];
  tax?: { profitBeforeTax: string; ratePct: number; suggested: string; booked: string };
  undo?: boolean;
}
interface Data {
  adjustments: Adjustment[];
  year: { id: string; title: string; startDate: string; endDate: string; status: "OPEN" | "CLOSED"; closedAt: string | null; closedByName: string | null };
  profit: string;
  nextYear: { id: string; title: string; status: string } | null;
  nextTitle: string;
  checks: Check[];
  canClose: boolean;
  canReopen: boolean;
  vouchers: { id: string; number: number; date: string; description: string; totalDebit: string }[];
  can: { manage: boolean };
}

export default function YearClosingClient({ yearId }: { yearId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [reopen, setReopen] = useState(false);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [tax, setTax] = useState<{ rate: string; amount: string } | null>(null);
  const [markFor, setMarkFor] = useState<Adjustment | null>(null);
  const [markNote, setMarkNote] = useState("");

  const load = useCallback(() => {
    api<Data>(`/api/admin/accounting/years/${yearId}`)
      .then(setD)
      .catch((e) => setError(e.message));
  }, [yearId]);
  useEffect(load, [load]);

  async function act(body: Record<string, unknown>, done: () => void) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ message?: string }>(`/api/admin/accounting/years/${yearId}`, { method: "POST", json: body });
      if (r?.message) setNotice(r.message);
      done();
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  if (!d) return error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">در حال بارگذاری…</p>;
  const closed = d.year.status === "CLOSED";
  const profit = BigInt(d.profit);
  const errors = d.checks.filter((c) => !c.ok && c.level === "error").length;
  const pendingAdj = d.adjustments.filter((a) => a.status === "todo").length;
  const taxItem = d.adjustments.find((a) => a.key === "incomeTax");
  const taxPreview = (rate: string) => {
    const r = Number(toLatinDigits(rate).replace("٫", "."));
    const base = BigInt(taxItem?.tax?.profitBeforeTax ?? "0");
    return Number.isFinite(r) && r > 0 && base > 0n ? String((base * BigInt(Math.round(r * 100))) / 10000n) : "";
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <PageHeader
        title={`${closed ? "سال مالی" : "بستن سال مالی"} ${faNum(d.year.title)}`}
        help="accountingClosing"
        back={{ href: "/admin/accounting/settings?tab=years", label: "سال‌های مالی" }}
        desc={`${formatJalali(new Date(d.year.startDate))} تا ${formatJalali(new Date(d.year.endDate))}`}
      />
      <ErrorText>{error}</ErrorText>
      {notice && <p className="rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-sm px-4 py-2.5">{notice}</p>}

      {/* وضعیت */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${closed ? "bg-gray-500/10 text-gray-500" : "bg-emerald-500/10 text-emerald-600"}`}>
            {closed ? <Lock className="h-6 w-6" aria-hidden /> : <LockOpen className="h-6 w-6" aria-hidden />}
          </div>
          <div className="flex-1 min-w-[12rem]">
            <p className="text-sm font-black text-gray-900 dark:text-white">{closed ? "این سال بسته است" : "این سال باز است"}</p>
            <p className="text-xs text-gray-500 mt-1 leading-6">
              {closed
                ? `بسته‌شده ${d.year.closedAt ? `در ${formatJalali(new Date(d.year.closedAt))}` : ""}${d.year.closedByName ? ` به دست ${d.year.closedByName}` : ""}. هیچ ثبت یا تغییری با تاریخ این سال ممکن نیست.`
                : "با بستن، سود یا زیان سال به «سود انباشته» می‌رود، مانده‌ی صندوق‌ها، بانک‌ها، اشخاص و کالا به سال بعد منتقل می‌شود و دفاتر این سال قفل می‌شوند."}
            </p>
          </div>
          <div className="text-left">
            <p className="text-[11px] font-bold text-gray-400">{profit >= 0n ? "سود سال" : "زیان سال"}</p>
            <Money value={profit < 0n ? -profit : profit} tone={profit >= 0n ? "green" : "red"} className="text-lg" />
          </div>
        </div>
      </Card>

      {!closed && (
        <>
          <Card className="p-4 sm:p-5">
            <SectionTitle title="۱. بررسی‌ها" />
            <ul className="space-y-2">
              {d.checks.map((c) => {
                const Icon = c.ok ? CheckCircle2 : c.level === "error" ? CircleX : AlertTriangle;
                const tone = c.ok ? "text-emerald-600" : c.level === "error" ? "text-red-600" : "text-amber-600";
                return (
                  <li key={c.key} className="flex gap-3 rounded-xl bg-gray-50 dark:bg-white/[0.03] px-3 py-2.5">
                    <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${tone}`} aria-hidden />
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-bold ${c.ok ? "text-gray-800 dark:text-gray-100" : tone}`}>{c.title}</p>
                      {c.detail && <p className="text-xs text-gray-500 mt-0.5 leading-6">{c.detail}</p>}
                    </div>
                    {c.href && !c.ok && (
                      <Link href={c.href} className={`${btn.small} self-center`}>
                        رسیدگی
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card className="p-4 sm:p-5">
            <SectionTitle title="۲. تعدیل‌های پایان سال" help="accountingYearEnd" />
            <p className="text-xs text-gray-500 leading-6 -mt-1 mb-3">
              سندهایی که باید پیش از بستن به همین سال برسند تا سود و ترازنامه درست باشد. هیچ‌کدام مانع بستن نیست؛ از بالا به پایین جلو بروید.
            </p>
            <ul className="space-y-2">
              {d.adjustments.map((a) => {
                const Icon = a.status === "done" ? CheckCircle2 : a.status === "todo" ? CircleDashed : a.status === "wait" ? Clock : MinusCircle;
                const tone = a.status === "done" ? "text-emerald-600" : a.status === "todo" ? "text-amber-600" : "text-gray-400";
                return (
                  <li key={a.key} className="rounded-xl bg-gray-50 dark:bg-white/[0.03] px-3 py-2.5">
                    <div className="flex gap-3">
                      <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${tone}`} aria-hidden />
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm font-bold ${a.status === "na" ? "text-gray-400" : "text-gray-800 dark:text-gray-100"}`}>{a.title}</p>
                        <p className="text-xs text-gray-500 mt-0.5 leading-6">{a.detail}</p>
                        {a.mark?.done && <p className="text-[11px] text-gray-400 mt-0.5">علامت: {a.mark.by} — {formatJalali(new Date(a.mark.at))}</p>}
                      </div>
                    </div>
                    {d.can.manage && a.status !== "na" && (
                      <div className="flex flex-wrap gap-2 mt-2 pr-8">
                        {a.auto && (
                          <button disabled={busy} onClick={() => act({ action: "adjust", key: a.key }, () => undefined)} className={btn.small}>
                            <Wand2 className="h-3.5 w-3.5" aria-hidden />
                            {a.auto}
                          </button>
                        )}
                        {a.key === "incomeTax" && a.status !== "wait" && !a.mark?.done && a.tax && BigInt(a.tax.profitBeforeTax) > 0n && (
                          <button
                            disabled={busy}
                            onClick={() => setTax({ rate: faNum(a.tax!.ratePct), amount: a.undo ? a.tax!.booked : a.tax!.suggested })}
                            className={btn.small}
                          >
                            <Wand2 className="h-3.5 w-3.5" aria-hidden />
                            {a.undo ? "تغییر مبلغ" : "ثبت ذخیره‌ی مالیات"}
                          </button>
                        )}
                        {a.voucherIds?.map((v) => (
                          <Link key={v} href={`/admin/accounting/vouchers/${v}`} className={btn.small}>
                            دیدن سند
                          </Link>
                        ))}
                        {a.undo && (
                          <button disabled={busy} onClick={() => act({ action: "adjust", key: a.key, undo: true }, () => undefined)} className={btn.small}>
                            <Undo2 className="h-3.5 w-3.5" aria-hidden />
                            برگرداندن
                          </button>
                        )}
                        {a.href && a.status !== "done" && (
                          <Link href={a.href} className={btn.small}>
                            {a.hrefLabel ?? "رسیدگی"}
                          </Link>
                        )}
                        {a.markable && !a.mark?.done && a.status === "todo" && (
                          <button
                            disabled={busy}
                            onClick={() => {
                              setMarkNote("");
                              setMarkFor(a);
                            }}
                            className={btn.small}
                          >
                            {a.key === "stocktake" || a.key === "bank" ? "انجام شد (بیرون از برنامه)" : "لازم نیست"}
                          </button>
                        )}
                        {a.mark?.done && (
                          <button disabled={busy} onClick={() => act({ action: "mark", key: a.key, done: false }, () => undefined)} className={btn.small}>
                            برداشتن علامت
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card className="p-4 sm:p-5">
            <SectionTitle title="۳. چه اتفاقی می‌افتد" />
            <ol className="space-y-2.5 text-sm text-gray-700 dark:text-gray-200 leading-7 list-decimal pr-5">
              <li>
                درآمدها و هزینه‌های سال صفر می‌شوند و {profit >= 0n ? "سود" : "زیان"} <Money value={profit < 0n ? -profit : profit} /> به «سود انباشته» می‌رود.
              </li>
              <li>
                مانده‌ی همه‌ی صندوق‌ها، بانک‌ها، طلب‌ها و بدهی‌های اشخاص، چک‌ها و ارزش کالا با یک سند افتتاحیه به سال {faNum(d.nextTitle)} منتقل می‌شود
                {d.nextYear ? "" : ` (سال ${faNum(d.nextTitle)} خودکار ساخته می‌شود)`}.
              </li>
              <li>تاریخ قفل دفاتر روی {formatJalali(new Date(d.year.endDate))} می‌رود و سال جاری {faNum(d.nextTitle)} می‌شود.</li>
            </ol>
            <p className="text-xs text-gray-400 mt-3 leading-6">
              موجودی کالا، چک‌ها و فاکتورهای باز دست نمی‌خورند و در سال بعد همان‌طور ادامه دارند. گزارش‌های سال {faNum(d.year.title)} بعد از بستن همان عددهای قبل را نشان
              می‌دهند.
            </p>
          </Card>

          {d.can.manage && (
            <div className="sticky bottom-20 md:bottom-4 z-10">
              <Card className="p-3 flex flex-wrap items-center gap-3">
                <p className="flex-1 text-xs text-gray-500 min-w-[10rem]">
                  {!d.canClose ? `${faNum(errors)} مورد باید اول رسیدگی شود.` : pendingAdj ? `آماده است؛ ${faNum(pendingAdj)} تعدیل پایان سال هنوز مانده.` : "همه‌چیز آماده است."}
                </p>
                <button disabled={!d.canClose || busy} onClick={() => setConfirm(true)} className={btn.dark}>
                  <Lock className="h-4 w-4" aria-hidden />
                  بستن سال {faNum(d.year.title)}
                </button>
              </Card>
            </div>
          )}
        </>
      )}

      {closed && (
        <Card className="overflow-hidden">
          <div className="px-4 pt-4">
            <SectionTitle
              title="سندهای بستن"
              actions={
                d.can.manage &&
                d.canReopen && (
                  <button onClick={() => setReopen(true)} className={btn.small}>
                    <LockOpen className="h-3.5 w-3.5" aria-hidden />
                    بازگشایی
                  </button>
                )
              }
            />
          </div>
          <div className="divide-y divide-gray-100 dark:divide-white/5">
            {d.vouchers.map((v) => (
              <Link key={v.id} href={`/admin/accounting/vouchers/${v.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-white/[0.03]">
                <Badge tone="blue">سند {faNum(v.number)}</Badge>
                <span className="flex-1 text-sm text-gray-800 dark:text-gray-100">{v.description}</span>
                <span className="text-xs text-gray-400">{formatJalali(new Date(v.date))}</span>
              </Link>
            ))}
            {!d.vouchers.length && <p className="px-4 py-6 text-xs text-gray-400 text-center">این سال گردشی نداشت؛ سندی ساخته نشد.</p>}
          </div>
        </Card>
      )}

      <Sheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`بستن سال ${faNum(d.year.title)}`}
        footer={
          <button
            disabled={busy || typed.trim() !== faNum(d.year.title)}
            onClick={() => act({ action: "close" }, () => setConfirm(false))}
            className={`${btn.dark} w-full`}
          >
            {busy ? "در حال بستن…" : "بستن سال"}
          </button>
        }
      >
        <p className="text-sm text-gray-700 dark:text-gray-200 leading-7">
          بعد از بستن، هیچ فاکتور، دریافت، هزینه یا سندی با تاریخ سال {faNum(d.year.title)} ثبت یا اصلاح نمی‌شود. اگر لازم شد، مدیر می‌تواند سال را دوباره باز کند.
        </p>
        {pendingAdj > 0 && (
          <p className="mt-3 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs leading-6 px-3 py-2">
            {faNum(pendingAdj)} تعدیل پایان سال هنوز مانده ({d.adjustments.filter((a) => a.status === "todo").map((a) => a.title).join("، ")}). بعد از بستن، این سندها دیگر به این سال نمی‌رسند.
          </p>
        )}
        <label className="block mt-4">
          <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">برای تأیید، سال را بنویسید: {faNum(d.year.title)}</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value.replace(/[0-9]/g, (x) => faNum(x)))} className={inputCls} inputMode="numeric" autoFocus />
        </label>
      </Sheet>

      <Sheet
        open={reopen}
        onClose={() => setReopen(false)}
        title={`بازگشایی سال ${faNum(d.year.title)}`}
        footer={
          <button disabled={busy || !reason.trim()} onClick={() => act({ action: "reopen", reason }, () => setReopen(false))} className={`${btn.danger} w-full`}>
            {busy ? "…" : "بازگشایی سال"}
          </button>
        }
      >
        <p className="text-sm text-gray-700 dark:text-gray-200 leading-7">
          سندهای بستن و افتتاحیه‌ی سال بعد باطل می‌شوند و قفل دفاتر به پیش از این سال برمی‌گردد. بعد از اصلاح، سال را دوباره ببندید.
        </p>
        <label className="block mt-4">
          <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">دلیل بازگشایی</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="مثلاً: فاکتور خرید اسفند جا مانده بود" />
        </label>
      </Sheet>

      <Sheet
        open={!!tax}
        onClose={() => setTax(null)}
        title="ذخیره‌ی مالیات عملکرد"
        footer={
          <button
            disabled={busy || !tax?.amount || tax.amount === "0"}
            onClick={() => act({ action: "adjust", key: "incomeTax", amount: tax!.amount, ratePct: Number(toLatinDigits(tax!.rate).replace("٫", ".")) }, () => setTax(null))}
            className={`${btn.dark} w-full`}
          >
            {busy ? "…" : "ثبت سند"}
          </button>
        }
      >
        {tax && taxItem?.tax && (
          <div className="space-y-4">
            <p className="text-sm text-gray-700 dark:text-gray-200 leading-7">
              مالیاتی که برای سود امسال بدهکار می‌شوید، همین امسال هزینه می‌شود و تا روز پرداخت در «ذخیره‌ی مالیات عملکرد» می‌ماند. عدد دقیق را برگه‌ی قطعی می‌گوید؛ این برآورد است.
            </p>
            <div className="rounded-xl bg-gray-50 dark:bg-white/[0.03] px-3 py-2.5 text-sm flex items-center justify-between">
              <span className="text-gray-500">سود پیش از مالیات</span>
              <Money value={taxItem.tax.profitBeforeTax} />
            </div>
            <label className="block">
              <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">نرخ (درصد)</span>
              <input
                value={tax.rate}
                inputMode="decimal"
                onChange={(e) => {
                  const rate = e.target.value.replace(/[0-9]/g, (x) => faNum(x));
                  const amount = taxPreview(rate);
                  setTax({ rate, amount: amount || tax.amount });
                }}
                className={inputCls}
              />
              <span className="block text-[11px] text-gray-400 mt-1 leading-5">شرکت‌ها ۲۵٪. اشخاص حقیقی نرخ پلکانی دارند (۱۵ تا ۲۵٪)؛ اگر مالیات مقطوع یا علی‌الرأس دارید، همان مبلغ را بنویسید.</span>
            </label>
            <label className="block">
              <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">مبلغ مالیات (تومان)</span>
              <AmountInput value={tax.amount} onChange={(amount) => setTax({ ...tax, amount })} />
            </label>
            {BigInt(taxItem.tax.booked) > 0n && <p className="text-xs text-gray-500">سند قبلی ({formatAmount(taxItem.tax.booked)}) باطل و سند تازه ساخته می‌شود.</p>}
          </div>
        )}
      </Sheet>

      <Sheet
        open={!!markFor}
        onClose={() => setMarkFor(null)}
        title={markFor?.title ?? ""}
        footer={
          <button disabled={busy} onClick={() => act({ action: "mark", key: markFor!.key, done: true, note: markNote }, () => setMarkFor(null))} className={`${btn.dark} w-full`}>
            {busy ? "…" : "علامت بزن"}
          </button>
        }
      >
        <p className="text-sm text-gray-700 dark:text-gray-200 leading-7">
          {markFor?.key === "stocktake" || markFor?.key === "bank"
            ? "اگر این کار را بیرون از برنامه انجام داده‌اید (مثلاً شمارش روی کاغذ یا تطبیق با صورت‌حساب چاپی)، علامت بزنید."
            : "اگر این تعدیل به کسب‌وکار شما مربوط نیست، علامت بزنید."}{" "}
          علامت فقط یادداشت است و سندی نمی‌سازد.
        </p>
        <label className="block mt-4">
          <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">توضیح (اختیاری)</span>
          <input value={markNote} onChange={(e) => setMarkNote(e.target.value)} className={inputCls} placeholder="مثلاً: مالیات مقطوع داریم" maxLength={200} />
        </label>
      </Sheet>
    </div>
  );
}
