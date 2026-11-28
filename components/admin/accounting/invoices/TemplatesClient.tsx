"use client";

/**
 * قالب‌های فاکتور — webhesab-parity.md بخش ۳۵.
 * قالب با «ذخیره به‌عنوان قالب» در فرم یا جزئیات فاکتور ساخته می‌شود؛ اینجا فهرست، تغییر نام، حذف و شروع فاکتور از قالب.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Pencil, Repeat, Trash2, Users } from "lucide-react";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { INVOICE_TYPE_LABELS, type InvoiceTypeKey } from "@/lib/accounting/invoices/calc";
import { api, Badge, btn, Card, Chips, Empty, ErrorText, PageHeader } from "../ui";

interface Item {
  id: string;
  name: string;
  type: InvoiceTypeKey;
  total: string;
  lineCount: number;
  party: { id: string; name: string } | null;
  createdByName: string;
  updatedAt: string;
  _count: { recurrings: number };
}

const TYPES: InvoiceTypeKey[] = ["SALES", "PURCHASE", "PROFORMA"];

export default function TemplatesClient() {
  const [d, setD] = useState<{ items: Item[]; canWrite: InvoiceTypeKey[] } | null>(null);
  const [type, setType] = useState<InvoiceTypeKey | "ALL">("ALL");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ items: Item[]; canWrite: InvoiceTypeKey[] }>("/api/admin/accounting/invoices/templates")
      .then((x) => {
        setD(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function rename(t: Item) {
    const name = window.prompt("نام تازه‌ی قالب:", t.name);
    if (!name?.trim() || name.trim() === t.name) return;
    try {
      await api(`/api/admin/accounting/invoices/templates/${t.id}`, { method: "PUT", json: { name: name.trim() } });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    }
  }
  async function remove(t: Item) {
    if (!window.confirm(`قالب «${t.name}» حذف شود؟ فاکتورهایی که از آن ساخته شده‌اند دست نمی‌خورند.`)) return;
    try {
      await api(`/api/admin/accounting/invoices/templates/${t.id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "حذف نشد");
    }
  }

  const items = (d?.items ?? []).filter((t) => type === "ALL" || t.type === type);
  const present = TYPES.filter((t) => d?.items.some((x) => x.type === t));

  return (
    <div className="space-y-4">
      <PageHeader
        title="قالب‌های فاکتور"
        help="accountingInvoiceTemplates"
        back={{ href: "/admin/accounting/sales", label: "فروش" }}
        desc="فاکتوری که زیاد تکرار می‌شود (سبد ثابت یک مشتری، اجاره، خرید هفتگی از یک فروشنده) را یک بار قالب کنید؛ فاکتور بعدی با یک کلیک پر می‌شود."
        actions={
          <Link href="/admin/accounting/invoices/recurring" className={btn.soft}>
            <Repeat className="h-4 w-4" aria-hidden />
            فاکتور مکرر
          </Link>
        }
      />
      <ErrorText>{error}</ErrorText>
      {present.length > 1 && (
        <Chips value={type} onChange={setType} options={[{ value: "ALL", label: "همه" }, ...present.map((t) => ({ value: t, label: INVOICE_TYPE_LABELS[t] }))]} />
      )}
      {!d ? (
        !error && <p className="text-xs text-gray-400">در حال بارگذاری…</p>
      ) : !items.length ? (
        <Card className="p-6">
          <Empty title="هنوز قالبی نیست" desc="در فرم فاکتور فروش، خرید یا پیش‌فاکتور، اقلام را وارد کنید و پایین فرم «ذخیره به‌عنوان قالب» را بزنید. در صفحه‌ی هر فاکتور هم همین دکمه هست." />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {items.map((t) => {
            const write = d.canWrite.includes(t.type);
            return (
              <Card key={t.id} className="p-4 space-y-3">
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-black truncate">{t.name}</p>
                      <Badge tone={t.type === "PURCHASE" ? "amber" : t.type === "PROFORMA" ? "blue" : "green"}>{INVOICE_TYPE_LABELS[t.type]}</Badge>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      {faNum(t.lineCount)} ردیف{t.party ? ` · ${t.party.name}` : ""}
                      {t._count.recurrings > 0 && (
                        <>
                          {" · "}
                          <Link href="/admin/accounting/invoices/recurring" className="text-blue-600 font-bold">
                            در {faNum(t._count.recurrings)} فاکتور مکرر
                          </Link>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="text-left shrink-0">
                    <p className="text-sm font-black tabular-nums">{formatAmount(t.total)}</p>
                    <p className="text-[10px] text-gray-400">تومان</p>
                  </div>
                </div>
                {write && (
                  <div className="flex flex-wrap gap-2">
                    <Link href={`/admin/accounting/invoices/new?type=${t.type}&template=${t.id}`} className={btn.primary}>
                      {INVOICE_TYPE_LABELS[t.type]} از این قالب
                    </Link>
                    <Link href={`/admin/accounting/invoices/new?type=${t.type}&template=${t.id}&batch=1`} className={btn.small} title="یک فاکتور برای چند مشتری">
                      <Users className="h-3.5 w-3.5" aria-hidden />
                      گروهی
                    </Link>
                    <button onClick={() => rename(t)} className={btn.small}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      نام
                    </button>
                    <button onClick={() => remove(t)} className={`${btn.small} !text-red-600`}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      حذف
                    </button>
                  </div>
                )}
                {write && (
                  <p className="text-[11px] text-gray-400 leading-5">
                    برای تغییر اقلام: «از این قالب» را باز کنید، ردیف‌ها را عوض کنید و «ذخیره به‌عنوان قالب» را با همین نام بزنید.
                  </p>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
