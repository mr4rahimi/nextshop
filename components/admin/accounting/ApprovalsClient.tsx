"use client";

/**
 * در انتظار تأیید (تأیید نفر دوم) — webhesab-parity.md بخش ۳۴.۸.
 * تأییدکننده همه‌ی درخواست‌ها را می‌بیند و تأیید (اجرا) یا رد می‌کند؛ بقیه درخواست‌های خودشان را و می‌توانند پس بگیرند.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Clock, ShieldCheck, XCircle } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum } from "@/lib/accounting/money";
import { api, Badge, btn, Card, Chips, Empty, ErrorText, inputCls, Money, PageHeader, Sheet } from "./ui";

type Kind = "VOUCHER" | "TEMPLATE" | "VOID_VOUCHER" | "REVERSE_VOUCHER" | "VOID_INVOICE" | "VOID_MONEY";
interface Item {
  id: string;
  number: number;
  kind: Kind;
  targetId: string | null;
  title: string;
  amount: string;
  reason: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELED";
  requestedById: string | null;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  resultId: string | null;
}
interface Data {
  items: Item[];
  pending: number;
  approver: boolean;
  me: string;
  rules: { approveManualVouchers: boolean; approveVoids: boolean } | null;
}
interface Detail {
  lines: { account: string; party: string | null; treasury: string | null; debit: string; credit: string; description: string | null }[];
  date: string | null;
  description: string | null;
}

const KIND: Record<Kind, { label: string; tone: "blue" | "red" | "amber" | "gray" }> = {
  VOUCHER: { label: "سند دستی", tone: "blue" },
  TEMPLATE: { label: "ورودی سریع", tone: "blue" },
  REVERSE_VOUCHER: { label: "سند معکوس", tone: "amber" },
  VOID_VOUCHER: { label: "ابطال سند", tone: "red" },
  VOID_INVOICE: { label: "ابطال فاکتور", tone: "red" },
  VOID_MONEY: { label: "ابطال دریافت/پرداخت", tone: "red" },
};
const STATUS: Record<Item["status"], string> = { PENDING: "در انتظار", APPROVED: "تأیید و اجرا شد", REJECTED: "رد شد", CANCELED: "پس گرفته شد" };

function targetHref(i: Item): string | null {
  if (!i.targetId) return null;
  if (i.kind === "VOID_INVOICE") return `/admin/accounting/invoices/${i.targetId}`;
  if (i.kind === "VOID_MONEY") return `/admin/accounting/money/${i.targetId}`;
  if (i.kind === "TEMPLATE") return null;
  return `/admin/accounting/vouchers/${i.targetId}`;
}
function resultHref(i: Item): string | null {
  if (!i.resultId || i.status !== "APPROVED") return null;
  if (i.kind === "VOUCHER" || i.kind === "TEMPLATE" || i.kind === "REVERSE_VOUCHER") return `/admin/accounting/vouchers/${i.resultId}`;
  return null;
}

export default function ApprovalsClient() {
  const [tab, setTab] = useState<"PENDING" | "DONE">("PENDING");
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Item | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const sent = useSearchParams().get("sent");
  const [notice, setNotice] = useState<string | null>(sent ? `درخواست ${faNum(sent)} برای تأیید نفر دوم فرستاده شد؛ تا تأیید نشود در دفاتر نمی‌نشیند.` : null);

  const load = useCallback(() => {
    api<Data>(`/api/admin/accounting/approvals?status=${tab}`)
      .then(setD)
      .catch((e) => setError(e.message));
  }, [tab]);
  useEffect(load, [load]);
  // ثبت هوشمند (docs/plans/smart-entry.md): مدرک‌هایی که حسابدار تأیید کرده و منتظر مدیرند
  const [smart, setSmart] = useState<{ id: string; number: number; title: string; partyName: string | null; total: string | null; submittedByName: string | null }[]>([]);
  useEffect(() => {
    api<{ items: typeof smart }>("/api/admin/accounting/smart?status=AWAITING")
      .then((x) => setSmart(x.items))
      .catch(() => setSmart([]));
  }, []);

  function show(i: Item) {
    setOpen(i);
    setNote("");
    setDetail(null);
    setError(null);
    if (i.kind === "VOUCHER") api<Detail>(`/api/admin/accounting/approvals?id=${i.id}`).then(setDetail).catch(() => {});
  }

  async function decide(action: "approve" | "reject" | "cancel") {
    if (!open) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/accounting/approvals", { method: "POST", json: { id: open.id, action, note } });
      setNotice(action === "approve" ? `درخواست ${faNum(open.number)} تأیید و اجرا شد.` : action === "reject" ? `درخواست ${faNum(open.number)} رد شد.` : `درخواست ${faNum(open.number)} پس گرفته شد.`);
      setOpen(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  const rulesOff = d?.rules && !d.rules.approveManualVouchers && !d.rules.approveVoids;
  const mine = open && open.requestedById === d?.me;

  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader
        title="در انتظار تأیید"
        help="accountingApprovals"
        desc={d?.approver ? "سند دستی و ابطال‌هایی که همکاران فرستاده‌اند؛ با تأیید شما اجرا می‌شوند." : "درخواست‌هایی که برای تأیید نفر دوم فرستاده‌اید."}
      />
      {notice && <p className="rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-sm px-4 py-2.5">{notice}</p>}
      {!open && <ErrorText>{error}</ErrorText>}
      {rulesOff && (
        <Card className="p-4 text-sm text-gray-600 dark:text-gray-300 leading-7">
          کنترل داخلی خاموش است؛ همه مستقیم ثبت و باطل می‌کنند.{" "}
          <Link href="/admin/accounting/settings?tab=general" className="text-blue-600 hover:underline">
            تنظیمات حسابداری ← کنترل داخلی
          </Link>
        </Card>
      )}
      {smart.length > 0 && (
        <Card className="overflow-hidden divide-y divide-gray-100 dark:divide-white/5">
          <p className="px-4 py-2.5 text-xs font-black text-gray-700 dark:text-gray-200">ثبت هوشمند — منتظر تأیید مدیر ({faNum(smart.length)})</p>
          {smart.map((x) => (
            <Link key={x.id} href={`/admin/accounting/smart/${x.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-white/[0.03]">
              <span className="text-xs text-gray-400 w-10">{faNum(x.number)}</span>
              <Badge tone="blue">فاکتور خرید</Badge>
              <span className="flex-1 min-w-[12rem]">
                <span className="block text-sm text-gray-800 dark:text-gray-100">{x.partyName ?? x.title}</span>
                <span className="block text-[11px] text-gray-400 mt-0.5">بازبینی: {x.submittedByName}</span>
              </span>
              {x.total && <Money value={x.total} />}
            </Link>
          ))}
        </Card>
      )}
      <Chips
        value={tab}
        onChange={setTab}
        options={[
          { value: "PENDING", label: `در انتظار${d && tab === "PENDING" ? ` (${faNum(d.pending)})` : ""}` },
          { value: "DONE", label: "بررسی‌شده" },
        ]}
      />
      {d && !d.items.length && <Empty title={tab === "PENDING" ? "درخواستی منتظر نیست" : "هنوز درخواستی بررسی نشده"} />}
      {d && d.items.length > 0 && (
        <Card className="overflow-hidden divide-y divide-gray-100 dark:divide-white/5">
          {d.items.map((i) => (
            <button key={i.id} onClick={() => show(i)} className="w-full text-right flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-white/[0.03]">
              <span className="text-xs text-gray-400 w-10">{faNum(i.number)}</span>
              <Badge tone={KIND[i.kind].tone}>{KIND[i.kind].label}</Badge>
              <span className="flex-1 min-w-[12rem]">
                <span className="block text-sm text-gray-800 dark:text-gray-100">{i.title}</span>
                <span className="block text-[11px] text-gray-400 mt-0.5">
                  {i.requestedByName} — {formatJalali(new Date(i.requestedAt))}
                  {i.reason && ` — «${i.reason}»`}
                </span>
              </span>
              {BigInt(i.amount) > 0n && <Money value={i.amount} />}
              {i.status !== "PENDING" && (
                <span className={`text-xs ${i.status === "APPROVED" ? "text-emerald-600" : "text-gray-500"}`}>
                  {STATUS[i.status]}
                  {i.decidedByName && ` — ${i.decidedByName}`}
                </span>
              )}
            </button>
          ))}
        </Card>
      )}

      <Sheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={open ? `درخواست ${faNum(open.number)} — ${KIND[open.kind].label}` : ""}
        footer={
          open?.status === "PENDING" && (
            <div className="flex gap-2">
              {d?.approver && !mine && (
                <>
                  <button disabled={busy} onClick={() => decide("approve")} className={`${btn.primary} flex-1`}>
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                    تأیید و اجرا
                  </button>
                  <button disabled={busy || !note.trim()} onClick={() => decide("reject")} className={`${btn.danger} flex-1`}>
                    <XCircle className="h-4 w-4" aria-hidden />
                    رد
                  </button>
                </>
              )}
              {mine && (
                <button disabled={busy} onClick={() => decide("cancel")} className={`${btn.soft} flex-1`}>
                  پس گرفتن درخواست
                </button>
              )}
            </div>
          )
        }
      >
        {open && (
          <div className="space-y-4">
            <ErrorText>{error}</ErrorText>
            <div className="flex items-start gap-3">
              {open.status === "PENDING" ? <Clock className="h-5 w-5 text-amber-600 shrink-0" aria-hidden /> : <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0" aria-hidden />}
              <div className="text-sm leading-7">
                <p className="font-bold text-gray-900 dark:text-white">{open.title}</p>
                <p className="text-xs text-gray-500">
                  درخواست: {open.requestedByName} — {formatJalali(new Date(open.requestedAt))}
                </p>
                {open.reason && <p className="text-xs text-gray-500">دلیل: {open.reason}</p>}
                {open.status !== "PENDING" && (
                  <p className="text-xs text-gray-500">
                    {STATUS[open.status]}
                    {open.decidedByName && ` به دست ${open.decidedByName}`}
                    {open.decidedAt && ` — ${formatJalali(new Date(open.decidedAt))}`}
                    {open.decisionNote && ` — «${open.decisionNote}»`}
                  </p>
                )}
              </div>
            </div>
            {detail && (
              <div className="rounded-xl border border-gray-100 dark:border-white/10 overflow-hidden">
                <p className="text-xs text-gray-500 px-3 py-2 bg-gray-50 dark:bg-white/[0.03]">
                  {detail.date && formatJalali(new Date(detail.date))} — {detail.description}
                </p>
                <table className="w-full text-xs">
                  <thead className="text-gray-400">
                    <tr>
                      <th className="text-right font-normal px-3 py-1.5">حساب</th>
                      <th className="text-left font-normal px-3 py-1.5">بدهکار</th>
                      <th className="text-left font-normal px-3 py-1.5">بستانکار</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                    {detail.lines.map((l, k) => (
                      <tr key={k}>
                        <td className="px-3 py-1.5 text-gray-700 dark:text-gray-200">
                          {l.account}
                          {(l.party || l.treasury) && <span className="block text-[11px] text-gray-400">{l.party ?? l.treasury}</span>}
                          {l.description && <span className="block text-[11px] text-gray-400">{l.description}</span>}
                        </td>
                        <td className="px-3 py-1.5 text-left">{BigInt(l.debit) > 0n && <Money value={l.debit} />}</td>
                        <td className="px-3 py-1.5 text-left">{BigInt(l.credit) > 0n && <Money value={l.credit} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {targetHref(open) && (
                <Link href={targetHref(open)!} className={btn.small}>
                  دیدن {open.kind === "VOID_INVOICE" ? "فاکتور" : open.kind === "VOID_MONEY" ? "سند دریافت/پرداخت" : "سند"}
                </Link>
              )}
              {resultHref(open) && (
                <Link href={resultHref(open)!} className={btn.small}>
                  سند ساخته‌شده
                </Link>
              )}
            </div>
            {open.status === "PENDING" && d?.approver && !mine && (
              <label className="block">
                <span className="block text-xs font-bold text-gray-600 dark:text-gray-300 mb-1.5">یادداشت (برای رد لازم است)</span>
                <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} maxLength={300} placeholder="مثلاً: حساب اشتباه انتخاب شده" />
              </label>
            )}
            {open.status === "PENDING" && mine && <p className="text-xs text-gray-500 leading-6">نفر دیگری با مجوز «تأیید نفر دوم» باید این را تأیید کند.</p>}
          </div>
        )}
      </Sheet>
    </div>
  );
}
