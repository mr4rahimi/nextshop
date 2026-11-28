"use client";

/**
 * تسویه‌ی فصلی ارزش افزوده و پرداخت به سازمان — webhesab-parity.md بخش ۳۴.۷.
 * کارت بالای گزارش «ارزش افزوده» برای فصل انتخاب‌شده.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Landmark, Undo2 } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { dayValue, todayKey } from "@/lib/accounting/dates";
import { faNum, formatAmount } from "@/lib/accounting/money";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import AmountInput from "../AmountInput";
import { api, btn, Card, ErrorText, inputCls, Money, Sheet } from "../ui";

interface Status {
  label: string;
  from: string;
  to: string;
  ended: boolean;
  internal: boolean;
  period: { id: string; vatSales: string; vatPurchase: string; net: string; voucherId: string | null; createdByName: string; createdAt: string } | null;
  preview: { vatSales: string; vatPurchase: string; net: string; carried: { net: string } };
  canSettle: boolean;
  blocked: string | null;
  canUndo: boolean;
  payable: string;
  payableAccountId: string | null;
  payments: { id: string; number: number; date: string; amount: string; voucherId: string | null; treasury: string; season: string | null; note: string | null; createdByName: string }[];
  treasuries: { id: string; name: string; kind: string }[];
  can: { manage: boolean };
}

const abs = (v: string) => (BigInt(v) < 0n ? String(-BigInt(v)) : v);

export default function VatSettlement({ jy, season, onChange }: { jy: number; season: number; onChange?: () => void }) {
  const [d, setD] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState(false);
  const [reason, setReason] = useState("");
  const [pay, setPay] = useState<{ date: string; amount: string; treasuryId: string; note: string } | null>(null);
  const [voidPay, setVoidPay] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<Status>(`/api/admin/accounting/vat?jy=${jy}&season=${season}`)
      .then(setD)
      .catch((e) => setError(e.message));
  }, [jy, season]);
  useEffect(load, [load]);

  async function post(json: Record<string, unknown>, done: () => void) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/accounting/vat", { method: "POST", json });
      done();
      load();
      onChange?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  if (!d) return error ? <ErrorText>{error}</ErrorText> : null;
  if (!d.internal) return null;
  const payable = BigInt(d.payable);
  const carried = BigInt(d.preview.carried.net);
  const net = BigInt(d.period?.net ?? d.preview.net);

  return (
    <Card className="p-4 sm:p-5 space-y-4 print:hidden">
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap items-start gap-3">
        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${d.period ? "bg-emerald-500/10 text-emerald-600" : "bg-blue-500/10 text-blue-600"}`}>
          {d.period ? <CheckCircle2 className="h-5 w-5" aria-hidden /> : <Landmark className="h-5 w-5" aria-hidden />}
        </div>
        <div className="flex-1 min-w-[14rem]">
          <p className="text-sm font-black text-gray-900 dark:text-white">{d.period ? `ارزش افزوده‌ی ${d.label} تسویه شد` : `تسویه‌ی ارزش افزوده‌ی ${d.label}`}</p>
          <p className="text-xs text-gray-500 mt-1 leading-6">
            {d.period
              ? `${d.period.createdByName} — ${formatJalali(new Date(d.period.createdAt))}. مالیات فروش و خرید تا ${formatJalali(new Date(d.to))} بسته شد و خالصش به «ارزش افزوده‌ی قابل پرداخت به سازمان» رفت.`
              : d.blocked
                ? d.blocked
                : d.ended
                  ? "با تسویه، مالیاتی که از مشتری گرفتید و مالیاتی که به فروشنده دادید با هم بسته می‌شوند و فقط تفاوتشان به‌عنوان بدهی (یا طلب) از سازمان می‌ماند — همان عدد اظهارنامه."
                  : `فصل تا ${formatJalali(new Date(d.to))} ادامه دارد؛ بعد از آن تسویه می‌شود.`}
          </p>
        </div>
      </div>

      {!d.blocked && (
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-gray-50 dark:bg-white/[0.03] p-2.5">
            <p className="text-[11px] text-gray-500">مالیات فروش تا آخر فصل</p>
            <Money value={d.period?.vatSales ?? d.preview.vatSales} className="text-sm" />
          </div>
          <div className="rounded-xl bg-gray-50 dark:bg-white/[0.03] p-2.5">
            <p className="text-[11px] text-gray-500">مالیات خرید تا آخر فصل</p>
            <Money value={d.period?.vatPurchase ?? d.preview.vatPurchase} className="text-sm" />
          </div>
          <div className="rounded-xl bg-gray-50 dark:bg-white/[0.03] p-2.5">
            <p className="text-[11px] text-gray-500">{net < 0n ? "بستانکار از سازمان" : "قابل پرداخت"}</p>
            <Money value={abs(d.period?.net ?? d.preview.net)} tone={net < 0n ? "green" : "red"} className="text-sm" />
          </div>
        </div>
      )}
      {!d.period && !d.blocked && carried !== 0n && (
        <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 rounded-xl px-3 py-2 leading-6">
          {formatAmount(carried < 0n ? -carried : carried)} تومان {carried < 0n ? "بستانکاری" : "مالیات"} از فصل‌های قبل هنوز تسویه نشده (فصلی که تسویه نشد یا فاکتوری که بعد از تسویه با تاریخ قبل ثبت شد) و در همین تسویه می‌آید.
        </p>
      )}

      {d.can.manage && (
        <div className="flex flex-wrap gap-2">
          {d.canSettle && (
            <button disabled={busy} onClick={() => post({ action: "settle", jy, season }, () => undefined)} className={btn.dark}>
              تسویه‌ی فصل {d.label}
            </button>
          )}
          {d.period?.voucherId && (
            <Link href={`/admin/accounting/vouchers/${d.period.voucherId}`} className={btn.small}>
              دیدن سند تسویه
            </Link>
          )}
          {d.period && d.canUndo && (
            <button
              disabled={busy}
              onClick={() => {
                setReason("");
                setUndo(true);
              }}
              className={btn.small}
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden />
              برگرداندن تسویه
            </button>
          )}
        </div>
      )}

      <div className="border-t border-gray-100 dark:border-white/5 pt-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[12rem]">
            <p className="text-xs font-bold text-gray-500">{payable < 0n ? "بستانکاری شما از سازمان (در فصل بعد کم می‌شود)" : "بدهی ارزش افزوده به سازمان"}</p>
            {d.payableAccountId ? (
              <Link href={`/admin/accounting/accounts/${d.payableAccountId}`} className="hover:opacity-80">
                <Money value={abs(d.payable)} tone={payable > 0n ? "red" : payable < 0n ? "green" : undefined} className="text-lg" />
              </Link>
            ) : (
              <Money value="0" className="text-lg" />
            )}
          </div>
          {d.can.manage && payable > 0n && (
            <button
              onClick={() => setPay({ date: dayValue(todayKey()), amount: d.payable, treasuryId: d.treasuries.find((t) => t.kind === "BANK")?.id ?? d.treasuries[0]?.id ?? "", note: "" })}
              className={btn.dark}
            >
              پرداخت به سازمان
            </button>
          )}
        </div>
        {d.payments.length > 0 && (
          <div className="mt-3 divide-y divide-gray-100 dark:divide-white/5">
            {d.payments.map((p) => (
              <div key={p.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="text-xs text-gray-400 whitespace-nowrap">{formatJalali(new Date(p.date))}</span>
                <span className="flex-1 text-gray-700 dark:text-gray-200">
                  پرداخت {faNum(p.number)} از {p.treasury}
                  {p.season && <span className="text-xs text-gray-400"> — {p.season}</span>}
                </span>
                <Money value={p.amount} />
                {p.voucherId && (
                  <Link href={`/admin/accounting/vouchers/${p.voucherId}`} className="text-xs text-blue-600 hover:underline">
                    سند
                  </Link>
                )}
                {d.can.manage && (
                  <button
                    onClick={() => {
                      setReason("");
                      setVoidPay(p.id);
                    }}
                    className="text-xs text-red-600 hover:underline"
                  >
                    ابطال
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <Sheet
        open={undo}
        onClose={() => setUndo(false)}
        title={`برگرداندن تسویه‌ی ${d.label}`}
        footer={
          <button disabled={busy || !reason.trim()} onClick={() => post({ action: "undo", jy, season, reason }, () => setUndo(false))} className={`${btn.danger} w-full`}>
            {busy ? "…" : "برگرداندن"}
          </button>
        }
      >
        <p className="text-sm text-gray-700 dark:text-gray-200 leading-7">سند تسویه باطل می‌شود و مالیات فروش و خرید این فصل دوباره باز می‌مانند. پرداخت‌ها دست نمی‌خورند.</p>
        <label className="block mt-4">
          <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">دلیل</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="مثلاً: فاکتور خرید اسفند جا مانده بود" />
        </label>
      </Sheet>

      <Sheet
        open={!!voidPay}
        onClose={() => setVoidPay(null)}
        title="ابطال پرداخت"
        footer={
          <button disabled={busy || !reason.trim()} onClick={() => post({ action: "void-pay", id: voidPay, reason }, () => setVoidPay(null))} className={`${btn.danger} w-full`}>
            {busy ? "…" : "ابطال پرداخت"}
          </button>
        }
      >
        <label className="block">
          <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">دلیل</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
        </label>
      </Sheet>

      <Sheet
        open={!!pay}
        onClose={() => setPay(null)}
        title="پرداخت ارزش افزوده به سازمان"
        footer={
          <button
            disabled={busy || !pay?.amount || !pay.treasuryId}
            onClick={() => post({ action: "pay", ...pay, periodId: d.period?.id ?? null }, () => setPay(null))}
            className={`${btn.dark} w-full`}
          >
            {busy ? "…" : "ثبت پرداخت"}
          </button>
        }
      >
        {pay && (
          <div className="space-y-4">
            <label className="block">
              <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">تاریخ پرداخت</span>
              <JalaliDatePicker value={pay.date} onChange={(date) => setPay({ ...pay, date })} />
            </label>
            <label className="block">
              <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">از کدام بانک یا صندوق</span>
              <select value={pay.treasuryId} onChange={(e) => setPay({ ...pay, treasuryId: e.target.value })} className={inputCls}>
                {d.treasuries.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">مبلغ (تومان)</span>
              <AmountInput value={pay.amount} onChange={(amount) => setPay({ ...pay, amount })} />
              <span className="block text-[11px] text-gray-400 mt-1">پیش‌فرض همه‌ی بدهی است؛ اگر قسطی یا کمتر پرداخت کردید، مبلغ واقعی را بنویسید.</span>
            </label>
            <label className="block">
              <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">توضیح (اختیاری)</span>
              <input value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} className={inputCls} placeholder="مثلاً شماره‌ی پیگیری" maxLength={200} />
            </label>
          </div>
        )}
      </Sheet>
    </Card>
  );
}
