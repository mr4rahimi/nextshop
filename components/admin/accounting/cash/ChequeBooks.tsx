"use client";

/**
 * دسته‌چک‌ها — زبانه‌ی «چک‌ها ← صادره» و صفحه‌ی مستقل `/admin/accounting/cheques/books` (webhesab-parity.md بخش ۳۶).
 * هر دسته‌چک: برگ صادر/باطل/سفید، جاافتاده و شماره‌ی بعدی؛ کلیک ← گزارش برگ‌به‌برگ.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Plus } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount, toLatinDigits } from "@/lib/accounting/money";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { api, Badge, btn, Card, Empty, ErrorText, Field, inputCls, Sheet } from "../ui";

export interface BookRow {
  id: string;
  treasuryId: string;
  fromSerial: string;
  toSerial: string;
  isActive: boolean;
  title: string | null;
  receivedAt: string | null;
  note: string | null;
  leaves: number;
  used: number;
  voided: number;
  blank: number;
  gaps: number;
  next: string | null;
}
interface Data {
  items: BookRow[];
  banks: { id: string; name: string; isActive: boolean }[];
  lowBanks: { id: string; name: string; blank: number }[];
  can: { manage: boolean };
}

const digits = (v: string) => toLatinDigits(v).replace(/\D/g, "");

export default function ChequeBooks() {
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<{ treasuryId: string; fromSerial: string; toSerial: string; title: string; receivedAt: string; note: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Data>("/api/admin/accounting/cheques/books").then(setData).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function save() {
    setFormErr(null);
    try {
      await api("/api/admin/accounting/cheques/books", { method: "POST", json: { ...form, receivedAt: form?.receivedAt || null } });
      setForm(null);
      load();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "ثبت نشد");
    }
  }
  async function toggle(id: string, isActive: boolean) {
    await api("/api/admin/accounting/cheques/books", { method: "PATCH", json: { id, isActive } }).catch((e) => setError(e.message));
    load();
  }
  const bank = (id: string) => data?.banks.find((b) => b.id === id)?.name ?? "—";
  const count = form && /^\d+$/.test(form.fromSerial) && /^\d+$/.test(form.toSerial) ? BigInt(form.toSerial) - BigInt(form.fromSerial) + 1n : null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-gray-500 leading-6">فرم پرداخت شماره‌ی چک بعدی را از دسته‌چک فعال همان حساب پیشنهاد می‌کند. هر دسته‌چک را باز کنید تا برگ‌به‌برگ ببینید کدام صادر، باطل یا سفید است.</p>
        {data?.can.manage && data.banks.length > 0 && (
          <button
            onClick={() => {
              setFormErr(null);
              setForm({ treasuryId: data.banks.find((b) => b.isActive)?.id ?? "", fromSerial: "", toSerial: "", title: "", receivedAt: "", note: "" });
            }}
            className={btn.soft}
          >
            <Plus className="h-4 w-4" aria-hidden />
            دسته‌چک
          </button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
      {data?.lowBanks.map((b) => (
        <p key={b.id} className="flex items-center gap-1.5 text-xs rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 px-3 py-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          دسته‌چک «{b.name}» رو به اتمام است: {b.blank ? `فقط ${faNum(b.blank)} برگ سفید مانده` : "برگ سفیدی نمانده"}. دسته‌چک تازه بگیرید و اینجا ثبت کنید.
        </p>
      ))}
      <Card className="divide-y divide-gray-100 dark:divide-white/5 overflow-hidden">
        {data?.items.map((b) => (
          <div key={b.id} className="px-4 py-3 flex items-center gap-3">
            <Link href={`/admin/accounting/cheques/books/${b.id}`} className="flex-1 min-w-0 group">
              <div className="flex flex-wrap items-center gap-2">
                <p className={`text-sm font-bold group-hover:text-blue-600 ${b.isActive ? "" : "text-gray-400"}`}>
                  {bank(b.treasuryId)}
                  {b.title && <span className="font-normal text-gray-500"> — {b.title}</span>}
                </p>
                {!b.isActive && <Badge>بایگانی</Badge>}
                {b.gaps > 0 && <Badge tone="red">{faNum(b.gaps)} برگ جاافتاده</Badge>}
                {b.isActive && b.blank === 0 && <Badge tone="amber">تمام شد</Badge>}
              </div>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {faNum(b.fromSerial)} تا {faNum(b.toSerial)} · {faNum(b.used)} صادر{b.voided ? ` · ${faNum(b.voided)} باطل` : ""} · {faNum(b.blank)} سفید از {faNum(b.leaves)}
                {b.isActive && b.next && ` · بعدی ${faNum(b.next)}`}
                {b.receivedAt && ` · تحویل ${formatJalali(new Date(b.receivedAt))}`}
              </p>
              <div className="mt-1.5 h-1.5 rounded-full bg-gray-100 dark:bg-white/5 overflow-hidden flex">
                <span className="bg-blue-500" style={{ width: `${(b.used / b.leaves) * 100}%` }} />
                <span className="bg-gray-400" style={{ width: `${(b.voided / b.leaves) * 100}%` }} />
              </div>
            </Link>
            {data.can.manage && (
              <button onClick={() => toggle(b.id, !b.isActive)} className={btn.small}>
                {b.isActive ? "بایگانی" : "فعال"}
              </button>
            )}
          </div>
        ))}
        {data && !data.items.length && <Empty title="دسته‌چکی ثبت نشده" desc={data.banks.length ? "دسته‌چک هر حساب بانکی را اینجا تعریف کنید." : "اول یک حساب بانکی در «صندوق و بانک» بسازید."} />}
      </Card>
      {form && (
        <Sheet
          open
          onClose={() => setForm(null)}
          title="دسته‌چک تازه"
          help="accountingChequeBooks"
          footer={
            <button onClick={save} className={`${btn.primary} w-full`}>
              ثبت
            </button>
          }
        >
          <div className="space-y-3">
            <Field label="حساب بانکی">
              <select value={form.treasuryId} onChange={(e) => setForm({ ...form, treasuryId: e.target.value })} className={inputCls}>
                {data?.banks.filter((b) => b.isActive).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="شماره‌ی اولین برگ">
                <input value={form.fromSerial} onChange={(e) => setForm({ ...form, fromSerial: digits(e.target.value) })} className={inputCls} inputMode="numeric" dir="ltr" />
              </Field>
              <Field label="شماره‌ی آخرین برگ">
                <input value={form.toSerial} onChange={(e) => setForm({ ...form, toSerial: digits(e.target.value) })} className={inputCls} inputMode="numeric" dir="ltr" />
              </Field>
            </div>
            {count !== null && <p className={`text-xs ${count > 0n && count <= 500n ? "text-gray-500" : "text-red-600"}`}>{faNum(formatAmount(count > 0n ? count : 0n))} برگ</p>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="سری یا نام (اختیاری)">
                <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="مثلاً «سری ب»" className={inputCls} />
              </Field>
              <Field label="تاریخ تحویل از بانک">
                <JalaliDatePicker value={form.receivedAt} onChange={(v) => setForm({ ...form, receivedAt: v })} />
              </Field>
            </div>
            <Field label="توضیح (اختیاری)">
              <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputCls} />
            </Field>
            <ErrorText>{formErr}</ErrorText>
          </div>
        </Sheet>
      )}
    </div>
  );
}
