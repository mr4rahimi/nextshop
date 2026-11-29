"use client";

/**
 * گزارش دسته‌چک — هر برگ: صادر (به چه کسی، چقدر، سررسید، وضعیت)، باطل (دلیل) یا سفید؛ جاافتاده‌ها قرمز.
 * ابطال برگ (یک یا چند) و برگرداندن ابطال. webhesab-parity.md بخش ۳۶.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Printer, Ban, Undo2 } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, toLatinDigits } from "@/lib/accounting/money";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { api, Badge, btn, Card, Chips, ErrorText, Field, inputCls, Money, PageHeader, Sheet } from "../ui";
import { CHEQUE_LABEL, chequeTone } from "./ChequesList";

type Leaf =
  | { serial: string; state: "ISSUED"; cheque: { id: string; amount: string; dueDate: string; issueDate: string | null; status: string; sayadId: string | null; party: { id: string; name: string } } }
  | { serial: string; state: "VOID"; leaf: { reason: string; date: string; byName: string } }
  | { serial: string; state: "BLANK"; gap: boolean };

interface Data {
  book: { id: string; fromSerial: string; toSerial: string; title: string | null; note: string | null; receivedAt: string | null; isActive: boolean; createdByName: string | null; createdAt: string };
  bank: { id: string; name: string; bankName: string | null; accountNo: string | null } | null;
  stats: { leaves: number; used: number; voided: number; blank: number; gaps: number; next: string | null; outstanding: string; outstandingCount: number; total: string };
  leaves: Leaf[];
  can: { manage: boolean };
}

type View = "all" | "ISSUED" | "VOID" | "BLANK" | "GAP" | "OPEN";
const REASONS = ["خط خورد / اشتباه نوشته شد", "پاره شد", "گم شد", "به بانک برگردانده شد"];
const digits = (v: string) => toLatinDigits(v).replace(/\D/g, "");

export default function ChequeBookDetail({ id }: { id: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("all");
  const [form, setForm] = useState<{ serial: string; toSerial: string; reason: string; date: string } | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Data>(`/api/admin/accounting/cheques/books/${id}`)
      .then((x) => {
        setD(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  const rows = useMemo(
    () =>
      (d?.leaves ?? []).filter((l) =>
        view === "all"
          ? true
          : view === "GAP"
            ? l.state === "BLANK" && l.gap
            : view === "OPEN"
              ? l.state === "ISSUED" && l.cheque.status === "ISSUED"
              : l.state === view,
      ),
    [d, view],
  );

  async function voidSave() {
    if (!form) return;
    setBusy(true);
    setFormErr(null);
    try {
      await api(`/api/admin/accounting/cheques/books/${id}`, { method: "POST", json: { action: "void", ...form, toSerial: form.toSerial || null } });
      setForm(null);
      load();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "ثبت نشد");
    } finally {
      setBusy(false);
    }
  }
  async function unvoid(serial: string) {
    if (!window.confirm(`ابطال برگ ${faNum(serial)} برگردد و دوباره سفید شود؟`)) return;
    try {
      await api(`/api/admin/accounting/cheques/books/${id}`, { method: "POST", json: { action: "unvoid", serial } });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    }
  }

  if (!d) return error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">در حال بارگذاری…</p>;
  const s = d.stats;
  const stat = (v: View, label: string, value: number, tone = "") => (
    <button type="button" onClick={() => setView(view === v ? "all" : v)} className={`rounded-xl px-3 py-2 text-right transition print:border print:border-gray-300 ${view === v ? "bg-blue-50 dark:bg-blue-500/10 ring-1 ring-blue-300" : "bg-gray-50 dark:bg-white/5 hover:bg-gray-100"}`}>
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className={`text-lg font-black tabular-nums ${tone}`}>{faNum(value)}</p>
    </button>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={`دسته‌چک ${d.bank?.name ?? ""}${d.book.title ? ` — ${d.book.title}` : ""}`}
        help="accountingChequeBooks"
        back={{ href: "/admin/accounting/cheques/books", label: "دسته‌چک‌ها" }}
        desc={`برگ ${faNum(d.book.fromSerial)} تا ${faNum(d.book.toSerial)}${d.bank?.accountNo ? ` · حساب ${faNum(d.bank.accountNo)}` : ""}${d.book.receivedAt ? ` · تحویل ${formatJalali(new Date(d.book.receivedAt))}` : ""}${d.book.isActive ? "" : " · بایگانی"}${d.book.note ? ` · ${d.book.note}` : ""}`}
        actions={
          <>
            {d.can.manage && s.blank > 0 && (
              <button onClick={() => { setFormErr(null); setForm({ serial: s.next ?? "", toSerial: "", reason: REASONS[0], date: "" }); }} className={`${btn.soft} print:hidden`}>
                <Ban className="h-4 w-4" aria-hidden />
                ابطال برگ
              </button>
            )}
            <button onClick={() => window.print()} className={`${btn.soft} print:hidden`}>
              <Printer className="h-4 w-4" aria-hidden />
              چاپ
            </button>
          </>
        }
      />
      <ErrorText>{error}</ErrorText>

      <div className="grid gap-2 grid-cols-2 sm:grid-cols-5">
        {stat("ISSUED", "صادر شده", s.used, "text-blue-600")}
        {stat("OPEN", "منتظر پاس", s.outstandingCount, "text-amber-600")}
        {stat("VOID", "باطل", s.voided, "text-gray-500")}
        {stat("BLANK", "سفید", s.blank)}
        {stat("GAP", "جاافتاده", s.gaps, s.gaps ? "text-red-600" : "")}
      </div>
      <Card className="p-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-gray-500">
        <span>
          جمع چک‌های این دسته: <Money value={s.total} />
        </span>
        <span>
          منتظر پاس: <Money value={s.outstanding} />
        </span>
        {d.book.isActive && s.next && <span>شماره‌ی بعدی فرم پرداخت: <b className="text-gray-800 dark:text-gray-200">{faNum(s.next)}</b></span>}
      </Card>
      {s.gaps > 0 && (
        <p className="text-xs rounded-xl bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 px-3 py-2 leading-6 print:hidden">
          {faNum(s.gaps)} برگ سفید پیش از آخرین برگ مصرف‌شده مانده. اگر چکش را نوشته‌اید از «پرداخت» ثبتش کنید؛ اگر خراب یا گم شده «ابطال برگ» بزنید.
        </p>
      )}

      <div className="print:hidden">
        <Chips
          value={view}
          onChange={setView}
          options={[
            { value: "all", label: "همه", count: s.leaves },
            { value: "ISSUED", label: "صادر شده", count: s.used },
            { value: "OPEN", label: "منتظر پاس", count: s.outstandingCount },
            { value: "VOID", label: "باطل", count: s.voided },
            { value: "BLANK", label: "سفید", count: s.blank },
            ...(s.gaps ? [{ value: "GAP" as View, label: "جاافتاده", count: s.gaps }] : []),
          ]}
        />
      </div>

      <Card className="divide-y divide-gray-100 dark:divide-white/5 overflow-hidden">
        {rows.map((l) => (
          <div key={l.serial} className={`px-4 py-2.5 flex items-center gap-3 text-sm ${l.state === "BLANK" && l.gap ? "bg-red-50/60 dark:bg-red-500/5" : ""}`}>
            <span className="w-24 shrink-0 font-bold tabular-nums" dir="ltr">{faNum(l.serial)}</span>
            {l.state === "ISSUED" ? (
              <Link href={`/admin/accounting/cheques/${l.cheque.id}`} className="flex-1 min-w-0 flex flex-wrap items-center gap-x-3 gap-y-0.5 hover:text-blue-600">
                <span className="font-bold truncate">{l.cheque.party.name}</span>
                <Money value={l.cheque.amount} />
                <span className="text-xs text-gray-500">سررسید {formatJalali(new Date(l.cheque.dueDate))}</span>
                <Badge tone={chequeTone(l.cheque.status)}>{CHEQUE_LABEL("ISSUED", l.cheque.status)}</Badge>
              </Link>
            ) : l.state === "VOID" ? (
              <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-3 text-xs text-gray-500">
                <Badge>باطل</Badge>
                <span>{l.leaf.reason}</span>
                <span>
                  {formatJalali(new Date(l.leaf.date))} · {l.leaf.byName}
                </span>
              </div>
            ) : (
              <div className="flex-1 text-xs">{l.gap ? <span className="text-red-600 font-bold">سفید — جاافتاده</span> : <span className="text-gray-400">سفید</span>}</div>
            )}
            {d.can.manage && l.state === "BLANK" && (
              <button onClick={() => { setFormErr(null); setForm({ serial: l.serial, toSerial: "", reason: REASONS[0], date: "" }); }} className={`${btn.small} print:hidden`}>
                <Ban className="h-3.5 w-3.5" aria-hidden />
                ابطال
              </button>
            )}
            {d.can.manage && l.state === "VOID" && (
              <button onClick={() => unvoid(l.serial)} className={`${btn.small} print:hidden`}>
                <Undo2 className="h-3.5 w-3.5" aria-hidden />
                برگرداندن
              </button>
            )}
          </div>
        ))}
        {!rows.length && <p className="text-xs text-gray-400 text-center py-6">برگی در این دسته نیست.</p>}
      </Card>

      <Sheet
        open={!!form}
        onClose={() => setForm(null)}
        title="ابطال برگ دسته‌چک"
        help="accountingChequeBooks"
        footer={
          <button onClick={voidSave} disabled={busy} className={`${btn.danger} w-full`}>
            {busy ? "در حال ثبت…" : "ابطال"}
          </button>
        }
      >
        {form && (
          <div className="space-y-3">
            <p className="text-xs text-gray-500 leading-6">برگ باطل‌شده اثر مالی ندارد؛ فقط از شماره‌های پیشنهادی رد می‌شود و در گزارش دسته‌چک با دلیلش می‌ماند. برای چکی که صادر شده، از صفحه‌ی خود چک «باطل / پس گرفته شد» بزنید.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="شماره‌ی برگ">
                <input value={form.serial} onChange={(e) => setForm({ ...form, serial: digits(e.target.value) })} className={inputCls} inputMode="numeric" dir="ltr" />
              </Field>
              <Field label="تا شماره (چند برگ، اختیاری)">
                <input value={form.toSerial} onChange={(e) => setForm({ ...form, toSerial: digits(e.target.value) })} className={inputCls} inputMode="numeric" dir="ltr" />
              </Field>
            </div>
            <Field label="دلیل">
              <div className="flex flex-wrap gap-1.5 mb-2">
                {REASONS.map((r) => (
                  <button key={r} type="button" onClick={() => setForm({ ...form, reason: r })} className={`px-2.5 py-1 rounded-lg text-xs font-bold ${form.reason === r ? "bg-blue-600 text-white" : "bg-gray-100 dark:bg-white/5 text-gray-600"}`}>
                    {r}
                  </button>
                ))}
              </div>
              <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputCls} />
            </Field>
            <Field label="تاریخ" hint="خالی = امروز">
              <JalaliDatePicker value={form.date} onChange={(v) => setForm({ ...form, date: v })} />
            </Field>
            <ErrorText>{formErr}</ErrorText>
          </div>
        )}
      </Sheet>
    </div>
  );
}
