"use client";

/**
 * تطبیق روزانه‌ی «کارتخوان در راه» — webhesab-parity.md بخش ۳۴.۸.
 * هر کارتخوان: روزهایی که فروش کارتی‌شان هنوز به بانک نرسیده، با سن و دیرکرد؛ پیشنهاد واریز از صورت‌حساب بانک؛
 * انتخاب روزها ← «ثبت واریز» (انتقال وجه با کارمزد).
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, CreditCard, Sparkles } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { dayValue, todayKey } from "@/lib/accounting/dates";
import { faNum, formatAmount } from "@/lib/accounting/money";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import AmountInput from "../AmountInput";
import { api, Badge, btn, Card, Empty, ErrorText, Field, inputCls, Money, PageHeader, Sheet } from "../ui";

interface Day {
  date: string;
  cardIn: string;
  open: string;
  age: number;
  late: boolean;
  suggestion: { rowId: string; date: string; amount: string; fee: string; description: string | null } | null;
}
interface T {
  id: string;
  name: string;
  kind: "POS" | "GATEWAY";
  settleToId: string | null;
  balance: string;
  older: string;
  days: Day[];
  late: string;
  settlements: { date: string; amount: string; voucherId: string; number: number; description: string }[];
}
interface Data {
  lateDays: number;
  treasuries: T[];
  banks: { id: string; name: string }[];
  can: { settle: boolean };
}
interface Form {
  t: T;
  days: string[];
  date: string;
  toId: string;
  cleared: string;
  received: string;
}

const key = (d: string) => d.slice(0, 10);

export default function PosClearingClient() {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Record<string, Set<string>>>({});
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Data>("/api/admin/accounting/treasury/pos-clearing")
      .then((x) => {
        setD(x);
        setSel({});
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const totals = useMemo(() => {
    const open = d?.treasuries.reduce((s, t) => s + BigInt(t.balance), 0n) ?? 0n;
    const late = d?.treasuries.reduce((s, t) => s + BigInt(t.late), 0n) ?? 0n;
    return { open, late };
  }, [d]);

  function toggle(t: T, day: string) {
    setSel((s) => {
      const cur = new Set(s[t.id] ?? []);
      if (cur.has(day)) cur.delete(day);
      else cur.add(day);
      return { ...s, [t.id]: cur };
    });
  }

  function start(t: T, days: Day[], suggestion?: Day["suggestion"]) {
    const cleared = days.reduce((s, x) => s + BigInt(x.open), 0n);
    setForm({
      t,
      days: days.map((x) => key(x.date)),
      date: suggestion ? key(suggestion.date) : dayValue(todayKey()),
      toId: t.settleToId ?? d?.banks[0]?.id ?? "",
      cleared: String(cleared),
      received: suggestion ? suggestion.amount : String(cleared),
    });
    setError(null);
  }

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>("/api/admin/accounting/treasury/pos-clearing", {
        method: "POST",
        json: { treasuryId: form.t.id, toTreasuryId: form.toId, date: form.date, cleared: form.cleared, received: form.received, days: form.days },
      });
      setNotice(`تسویه‌ی ${form.t.name} ثبت شد (${formatAmount(form.received)} تومان به بانک${BigInt(form.cleared) > BigInt(form.received || "0") ? `، کارمزد ${formatAmount(BigInt(form.cleared) - BigInt(form.received || "0"))}` : ""}).`);
      setForm(null);
      load();
      void r;
    } catch (e) {
      setError(e instanceof Error ? e.message : "ثبت نشد");
    } finally {
      setBusy(false);
    }
  }

  const fee = form ? BigInt(form.cleared || "0") - BigInt(form.received || "0") : 0n;

  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader
        title="تطبیق کارتخوان"
        help="accountingPosClearing"
        back={{ href: "/admin/accounting/treasury", label: "صندوق و بانک" }}
        desc="فروش کارتی هر روز باید یکی دو روز بعد به بانک برسد. اینجا روزهایی را می‌بینید که هنوز تسویه‌اش ثبت نشده."
      />
      {notice && <p className="rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-sm px-4 py-2.5">{notice}</p>}
      {!form && <ErrorText>{error}</ErrorText>}
      {d && (
        <div className="grid grid-cols-2 gap-3">
          <Card className="p-4">
            <p className="text-[11px] text-gray-500">جمع در راه (هنوز به بانک نرسیده)</p>
            <Money value={totals.open} className="text-lg" />
          </Card>
          <Card className="p-4">
            <p className="text-[11px] text-gray-500">دیرکرد (بیش از {faNum(d.lateDays)} روز)</p>
            <Money value={totals.late} tone={totals.late > 0n ? "red" : "green"} className="text-lg" />
          </Card>
        </div>
      )}
      {d && !d.treasuries.length && <Empty title="کارتخوان یا درگاهی تعریف نشده" />}
      {d?.treasuries.map((t) => {
        const picked = t.days.filter((x) => sel[t.id]?.has(key(x.date)));
        const pickedSum = picked.reduce((s, x) => s + BigInt(x.open), 0n);
        return (
          <Card key={t.id} className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-gray-100 dark:border-white/5">
              <CreditCard className="h-5 w-5 text-blue-600" aria-hidden />
              <Link href={`/admin/accounting/treasury/${t.id}`} className="flex-1 min-w-[10rem] text-sm font-black hover:text-blue-600">
                {t.name}
                {t.kind === "GATEWAY" && <span className="text-xs font-normal text-gray-400"> — درگاه</span>}
              </Link>
              {BigInt(t.late) > 0n && <Badge tone="red">دیرکرد {formatAmount(t.late)}</Badge>}
              <span className="text-xs text-gray-500">در راه</span>
              <Money value={t.balance} />
            </div>
            {!t.days.length ? (
              <p className="flex items-center gap-2 px-4 py-4 text-sm text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> همه‌ی فروش‌های کارتی تسویه شده‌اند.
              </p>
            ) : (
              <div className="divide-y divide-gray-100 dark:divide-white/5">
                {t.days.map((x) => (
                  <div key={x.date} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                    {d.can.settle && <input type="checkbox" checked={!!sel[t.id]?.has(key(x.date))} onChange={() => toggle(t, key(x.date))} aria-label="انتخاب روز" />}
                    <span className="w-24 text-sm">{formatJalali(new Date(x.date))}</span>
                    <span className={`w-20 text-xs ${x.late ? "text-red-600 font-bold" : "text-gray-400"}`}>
                      {x.late && <AlertTriangle className="inline h-3.5 w-3.5 ml-1" aria-hidden />}
                      {x.age === 0 ? "امروز" : `${faNum(x.age)} روز پیش`}
                    </span>
                    <span className="flex-1 min-w-[10rem] text-xs text-gray-500">
                      فروش کارتی <Money value={x.cardIn} />
                      {x.open !== x.cardIn && (
                        <>
                          {" "}— باز <Money value={x.open} />
                        </>
                      )}
                      {x.suggestion && (
                        <span className="block text-emerald-700 dark:text-emerald-300 mt-0.5">
                          <Sparkles className="inline h-3.5 w-3.5 ml-1" aria-hidden />
                          واریز {formatAmount(x.suggestion.amount)} در صورت‌حساب بانک {formatJalali(new Date(x.suggestion.date))}
                          {BigInt(x.suggestion.fee) > 0n && ` (کارمزد ${formatAmount(x.suggestion.fee)})`}
                        </span>
                      )}
                    </span>
                    {!x.suggestion && <Money value={x.open} />}
                    {d.can.settle && x.suggestion && (
                      <button onClick={() => start(t, [x], x.suggestion)} className={btn.small}>
                        ثبت با همین واریز
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {BigInt(t.older) !== 0n && (
              <p className="px-4 py-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/5">
                {formatAmount(BigInt(t.older) < 0n ? -BigInt(t.older) : BigInt(t.older))} تومان {BigInt(t.older) < 0n ? "بیشتر از فروش‌ها تسویه شده" : "از بیش از ۶ ماه پیش باز مانده"} — گردش همین کارتخوان را ببینید.
              </p>
            )}
            {d.can.settle && t.days.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.03]">
                <button
                  onClick={() =>
                    setSel((s) => ({ ...s, [t.id]: picked.length === t.days.length ? new Set() : new Set(t.days.map((x) => key(x.date))) }))
                  }
                  className="text-xs text-blue-600 hover:underline"
                >
                  {picked.length === t.days.length ? "هیچ" : "همه"}
                </button>
                <span className="flex-1 text-xs text-gray-500">{picked.length ? `${faNum(picked.length)} روز — ${formatAmount(pickedSum)} تومان` : "روزهایی که یک‌جا واریز شده‌اند را انتخاب کنید"}</span>
                <button disabled={!picked.length} onClick={() => start(t, picked)} className={btn.primary}>
                  ثبت واریز
                </button>
              </div>
            )}
            {t.settlements.length > 0 && (
              <details className="px-4 py-2 border-t border-gray-100 dark:border-white/5">
                <summary className="cursor-pointer text-xs text-gray-500">تسویه‌های اخیر ({faNum(t.settlements.length)})</summary>
                <div className="divide-y divide-gray-100 dark:divide-white/5 mt-1">
                  {t.settlements.map((x) => (
                    <Link key={x.voucherId} href={`/admin/accounting/vouchers/${x.voucherId}`} className="flex items-center gap-3 py-1.5 text-xs hover:text-blue-600">
                      <span className="w-24 text-gray-400">{formatJalali(new Date(x.date))}</span>
                      <span className="flex-1 truncate">{x.description}</span>
                      <Money value={x.amount} />
                    </Link>
                  ))}
                </div>
              </details>
            )}
          </Card>
        );
      })}

      <Sheet
        open={!!form}
        onClose={() => setForm(null)}
        title={form ? `ثبت واریز ${form.t.name}` : ""}
        footer={
          <button disabled={busy || !form?.toId || !form.received || fee < 0n} onClick={save} className={`${btn.primary} w-full`}>
            {busy ? "…" : "ثبت تسویه"}
          </button>
        }
      >
        {form && (
          <div className="space-y-4">
            <ErrorText>{error}</ErrorText>
            <div className="rounded-xl bg-gray-50 dark:bg-white/[0.03] px-3 py-2.5 text-sm flex items-center justify-between">
              <span className="text-gray-500">فروش کارتی روزهای انتخاب‌شده ({faNum(form.days.length)} روز)</span>
              <Money value={form.cleared} />
            </div>
            <Field label="تاریخ واریز به بانک">
              <JalaliDatePicker value={form.date} onChange={(date) => setForm({ ...form, date })} />
            </Field>
            <Field label="بانک">
              <select value={form.toId} onChange={(e) => setForm({ ...form, toId: e.target.value })} className={inputCls}>
                <option value="">انتخاب کنید</option>
                {d?.banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="مبلغی که در صورت‌حساب بانک نشسته (تومان)" hint="تفاوتش با فروش کارتی، کارمزد بانکی ثبت می‌شود.">
              <AmountInput value={form.received} onChange={(received) => setForm({ ...form, received })} />
            </Field>
            <p className={`text-xs ${fee < 0n ? "text-red-600" : "text-gray-500"}`}>
              {fee < 0n ? "واریزی از فروش بیشتر است؛ روزهای بیشتری انتخاب کنید." : fee > 0n ? `کارمزد: ${formatAmount(fee)} تومان` : "بی کارمزد"}
            </p>
          </div>
        )}
      </Sheet>
    </div>
  );
}
