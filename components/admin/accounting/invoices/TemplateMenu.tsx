"use client";

/**
 * «از قالب» — فهرست قالب‌های همین نوع فاکتور؛ انتخاب = فرم تازه از قالب (webhesab-parity.md بخش ۳۵).
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BookCopy, ChevronDown } from "lucide-react";
import { faNum, formatAmount } from "@/lib/accounting/money";
import type { InvoiceTypeKey } from "@/lib/accounting/invoices/calc";
import { api, btn } from "../ui";

interface Item {
  id: string;
  name: string;
  total: string;
  lineCount: number;
  party: { name: string } | null;
}

export default function TemplateMenu({ type, batch, current }: { type: InvoiceTypeKey; batch?: boolean; current?: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || items) return;
    api<{ items: Item[] }>(`/api/admin/accounting/invoices/templates?type=${type}`)
      .then((d) => setItems(d.items))
      .catch(() => setItems([]));
  }, [open, items, type]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((x) => !x)} className={btn.soft}>
        <BookCopy className="h-4 w-4" aria-hidden />
        از قالب
        <ChevronDown className="h-3.5 w-3.5" aria-hidden />
      </button>
      {open && (
        <div className="absolute end-0 mt-1 z-40 w-72 max-h-80 overflow-y-auto rounded-xl bg-white dark:bg-gray-800 shadow-xl border border-gray-100 dark:border-white/10 p-1">
          {!items && <p className="text-xs text-gray-400 p-3">در حال بارگذاری…</p>}
          {items?.length === 0 && (
            <p className="text-xs text-gray-500 p-3 leading-6">هنوز قالبی نیست. اقلام را وارد کنید و پایین فرم «ذخیره به‌عنوان قالب» را بزنید.</p>
          )}
          {items?.map((t) => (
            <Link
              key={t.id}
              href={`/admin/accounting/invoices/new?type=${type}&template=${t.id}${batch ? "&batch=1" : ""}`}
              className={`block rounded-lg px-3 py-2 hover:bg-gray-50 dark:hover:bg-white/5 ${t.id === current ? "bg-blue-50 dark:bg-blue-500/10" : ""}`}
            >
              <p className="text-sm font-bold truncate">{t.name}</p>
              <p className="text-[11px] text-gray-400">
                {faNum(t.lineCount)} ردیف · {formatAmount(t.total)} تومان{t.party ? ` · ${t.party.name}` : ""}
              </p>
            </Link>
          ))}
          <Link href="/admin/accounting/invoices/templates" className="block text-center text-xs font-bold text-blue-600 px-3 py-2 border-t border-gray-100 dark:border-white/10 mt-1">
            مدیریت قالب‌ها
          </Link>
        </div>
      )}
    </div>
  );
}
