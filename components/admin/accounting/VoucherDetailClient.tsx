"use client";

/** نمایش سند — ابطال و معکوس فقط برای سند دستی */

import PendingApproval, { type PendingInfo } from "./PendingApproval";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatJalali } from "@/lib/club/jalali";
import { dayValue, todayKey } from "@/lib/accounting/dates";
import { faNum, formatAmount } from "@/lib/accounting/money";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { rowHref, SOURCE_LABELS } from "./Statement";
import { api, Badge, btn, Card, ErrorText, Field, inputCls, Money, PageHeader, Sheet } from "./ui";
import Attachments from "./Attachments";

interface Line {
  id: string;
  seq: number;
  debit: string;
  credit: string;
  description: string | null;
  account: { id: string; code: string; name: string };
  party: { id: string; code: number; name: string } | null;
  treasury: { id: string; code: number; name: string } | null;
}
interface Data {
  pendingApproval?: PendingInfo | null;
  voucher: {
    id: string;
    number: number;
    date: string;
    description: string;
    status: "POSTED" | "VOID";
    source: string;
    sourceId: string | null;
    totalDebit: string;
    voidReason: string | null;
    createdByName: string;
    approvedByName?: string | null;
    createdAt: string;
    year: { title: string };
    lines: Line[];
  };
  reversedBy: { id: string; number: number } | null;
  reversalOf: { id: string; number: number } | null;
  /** شماره‌های پیش از مرتب‌سازی (webhesab-parity.md بخش ۳۷) */
  previousNumbers?: { at: string; byName: string; from: number; to: number }[];
  can: { manage: boolean };
}

export default function VoucherDetailClient({ id }: { id: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<"void" | "reverse" | null>(null);
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(dayValue(todayKey()));
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<number | null>(null);

  const load = useCallback(() => {
    api<Data>(`/api/admin/accounting/vouchers/${id}`)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const d = await api<{ id?: string; pending?: { number: number } }>(`/api/admin/accounting/vouchers/${id}`, {
        method: "POST",
        json: action === "void" ? { action, reason } : { action, date },
      });
      setAction(null);
      if (d.pending) setSent(d.pending.number);
      if (d.id) window.location.href = `/admin/accounting/vouchers/${d.id}`;
      else load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">در حال بارگذاری…</p>;
  const v = data.voucher;
  const manual = v.source === "MANUAL";
  const canAct = data.can.manage && manual && v.status === "POSTED";

  return (
    <div className="space-y-4">
      <PageHeader
        title={`سند شماره‌ی ${faNum(v.number)}`}
        help="accountingVouchers"
        back={{ href: "/admin/accounting/vouchers", label: "اسناد" }}
        actions={
          canAct && (
            <>
              {!data.reversedBy && !data.reversalOf && (
                <button onClick={() => setAction("reverse")} className={btn.soft}>
                  ↩️ سند معکوس
                </button>
              )}
              <button onClick={() => setAction("void")} className={btn.danger}>
                ابطال
              </button>
            </>
          )
        }
      />

      <PendingApproval p={data.pendingApproval} sent={data.pendingApproval ? null : sent} />
      {!!data.previousNumbers?.length && (
        <p className="text-xs rounded-xl bg-gray-50 dark:bg-white/5 text-gray-600 dark:text-gray-300 px-3 py-2 leading-6">
          {data.previousNumbers.map((p) => `در مرتب‌سازی ${formatJalali(new Date(p.at))} (${p.byName}) شماره‌ی ${faNum(p.from)} به ${faNum(p.to)} عوض شد`).join(" · ")}.{" "}
          <Link href="/admin/accounting/vouchers/renumber" className="text-blue-600 font-bold">مرتب‌سازی شماره‌ها</Link>
        </p>
      )}
      <Card className="p-4 space-y-2">
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={manual ? "amber" : "blue"}>{SOURCE_LABELS[v.source] ?? v.source}</Badge>
          {rowHref({ source: v.source, sourceId: v.sourceId, voucherId: v.id }).includes("/invoices/") && (
            <Link href={rowHref({ source: v.source, sourceId: v.sourceId, voucherId: v.id })} className="text-[10px] font-bold text-blue-600">
              دیدن فاکتور ←
            </Link>
          )}
          {v.source === "INVENTORY" && v.sourceId && (
            <Link
              href={v.sourceId.startsWith("adjust:") ? `/admin/accounting/inventory/adjustments/${v.sourceId.slice(7)}` : `/admin/accounting/inventory/counts/${v.sourceId}`}
              className="text-[10px] font-bold text-blue-600"
            >
              {v.sourceId.startsWith("adjust:") ? "دیدن سند ورود/خروج کالا ←" : "دیدن انبارگردانی ←"}
            </Link>
          )}
          {v.source === "LOAN" && v.sourceId && (
            <Link href={`/admin/accounting/loans/${v.sourceId.split(":")[0]}`} className="text-[10px] font-bold text-blue-600">
              دیدن وام ←
            </Link>
          )}
          {v.source === "FIXED_ASSET" && v.sourceId?.startsWith("asset:") && (
            <Link href={`/admin/accounting/assets/${v.sourceId.split(":")[1]}`} className="text-[10px] font-bold text-blue-600">
              دیدن دارایی ←
            </Link>
          )}
          {(v.source === "PREPAID" || (v.source === "FIXED_ASSET" && v.sourceId?.startsWith("dep:"))) && (
            <Link href={`/admin/accounting/assets?tab=${v.source === "PREPAID" ? (v.sourceId?.startsWith("deposit:") ? "deposits" : "prepaid") : "assets"}`} className="text-[10px] font-bold text-blue-600">
              {v.source === "PREPAID" ? (v.sourceId?.startsWith("deposit:") ? "دیدن ودیعه‌ها ←" : "دیدن پیش‌پرداخت‌ها ←") : "دیدن دفتر دارایی ←"}
            </Link>
          )}
          {manual && v.sourceId?.startsWith("recon:") && (
            <Link href={`/admin/accounting/treasury/reconcile/${v.sourceId.slice(6)}`} className="text-[10px] font-bold text-blue-600">
              ثبت‌شده در تطبیق بانک ←
            </Link>
          )}
          {manual && v.sourceId?.startsWith("template:") && (
            <Link href={`/admin/accounting/vouchers/templates/${v.sourceId.slice(9)}`} className="text-[10px] font-bold text-blue-600">
              ثبت‌شده با ورودی سریع ←
            </Link>
          )}
          <Badge>سال مالی {faNum(v.year.title)}</Badge>
          {v.status === "VOID" && <Badge tone="red">باطل شده</Badge>}
        </div>
        <p className="text-sm font-bold text-gray-900 dark:text-white">{v.description}</p>
        <p className="text-xs text-gray-500">
          تاریخ سند {formatJalali(new Date(v.date))} · ثبت: {v.createdByName}، {formatJalali(new Date(v.createdAt))}
          {v.approvedByName && ` · تأیید نفر دوم: ${v.approvedByName}`}
        </p>
        {v.voidReason && <p className="text-xs text-red-600">دلیل ابطال: {v.voidReason}</p>}
        {data.reversedBy && (
          <p className="text-xs">
            با سند{" "}
            <Link className="text-blue-600 font-bold" href={`/admin/accounting/vouchers/${data.reversedBy.id}`}>
              {faNum(data.reversedBy.number)}
            </Link>{" "}
            معکوس شده است.
          </p>
        )}
        {data.reversalOf && (
          <p className="text-xs">
            معکوسِ سند{" "}
            <Link className="text-blue-600 font-bold" href={`/admin/accounting/vouchers/${data.reversalOf.id}`}>
              {faNum(data.reversalOf.number)}
            </Link>
          </p>
        )}
        {!manual && <p className="text-[11px] text-gray-400">این سند خودکار است و از همان جایی که ساختش اصلاح می‌شود.</p>}
      </Card>

      <Card className="overflow-hidden">
        <div className="divide-y divide-gray-100 dark:divide-white/5">
          {v.lines.map((l) => (
            <div key={l.id} className="grid grid-cols-[1fr_auto] md:grid-cols-[2fr_1.5fr_1fr_1fr] gap-2 px-4 py-3 items-center">
              <div className="min-w-0">
                <p className="text-sm font-bold text-gray-900 dark:text-white">
                  <Link href={`/admin/accounting/accounts/${l.account.id}`} className="hover:text-blue-600">
                    {l.account.name}
                  </Link>{" "}
                  <span className="text-[10px] text-gray-400 tabular-nums">{faNum(l.account.code)}</span>
                </p>
                {l.party && (
                  <Link href={`/admin/accounting/parties/${l.party.id}`} className="text-xs text-blue-600">
                    👤 {l.party.name}
                  </Link>
                )}
                {l.treasury && (
                  <Link href={`/admin/accounting/treasury/${l.treasury.id}`} className="text-xs text-blue-600">
                    🏦 {l.treasury.name}
                  </Link>
                )}
              </div>
              <p className="hidden md:block text-xs text-gray-500">{l.description}</p>
              <p className="text-sm tabular-nums font-bold text-left">{BigInt(l.debit) > 0n ? formatAmount(l.debit) : ""}</p>
              <p className="text-sm tabular-nums font-bold text-left md:col-start-4 col-start-2">{BigInt(l.credit) > 0n ? formatAmount(l.credit) : ""}</p>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between px-4 py-3 bg-gray-50 dark:bg-white/5 text-sm">
          <span className="font-bold">جمع (بدهکار = بستانکار)</span>
          <Money value={v.totalDebit} />
        </div>
      </Card>

      <Sheet
        open={!!action}
        onClose={() => setAction(null)}
        title={action === "void" ? "ابطال سند" : "سند معکوس"}
        help="accountingVouchers"
        footer={
          <button onClick={run} disabled={busy} className={`${action === "void" ? btn.danger : btn.primary} w-full`}>
            {busy ? "…" : action === "void" ? "باطل کن" : "ثبت سند معکوس"}
          </button>
        }
      >
        {action === "void" ? (
          <Field label="دلیل ابطال" hint="سند و شماره‌اش می‌ماند ولی در هیچ مانده‌ای شمرده نمی‌شود">
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} rows={3} autoFocus />
          </Field>
        ) : (
          <Field label="تاریخ سند معکوس" hint="برای وقتی که تاریخ سند اصلی قفل شده؛ یک سند برعکس در این تاریخ ثبت می‌شود">
            <JalaliDatePicker value={date} onChange={setDate} />
          </Field>
        )}
        <div className="mt-3">
          <ErrorText>{error}</ErrorText>
        </div>
      </Sheet>
      <Attachments docType="AccVoucher" docId={id} />
    </div>
  );
}
