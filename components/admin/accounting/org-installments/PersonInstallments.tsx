"use client";

/**
 * پرونده‌ی اقساط یک شخص — همه‌ی خریدهای اقساطی، هر کدام جدا و قسط به قسط (مثل «گزارش اقساط مشتریان» وب حساب).
 * در صفحه‌ی شخص (بخش «اقساط»)، گزارش اقساط اشخاص و صفحه‌ی سازمان (پنجره). docs/plans/org-installments.md بخش ۹.۵
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, FileText, Plus, Wallet } from "lucide-react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount, parseAmountInput } from "@/lib/accounting/money";
import { api, Badge, btn, Card, ErrorText, Field, inputCls, Sheet } from "../ui";
import { B, ContractSheet, Mini, MonthsPicker, orgColor, pct, STATUS_LABEL, type OrgLite } from "./shared";

interface Source {
  kind: "legacy" | "panel";
  amount: string;
  date: string | null;
  label: string;
}
interface Item {
  id: string;
  seq: number;
  dueDate: string;
  amount: string;
  paid: string;
  left: string;
  late: boolean;
  sources: Source[];
}
interface Contract {
  id: string;
  number: number;
  org: { id: string; name: string; color: string | null; selfPay: boolean };
  status: "ACTIVE" | "DONE" | "VOID";
  createdAt: string;
  total: string;
  net: string;
  months: number;
  paidCount: number;
  leftCount: number;
  paid: string;
  remaining: string;
  overdue: string;
  nextDue: string | null;
  lastDue: string | null;
  legacyRef: string | null;
  invoiceId: string | null;
  employeeCode: string | null;
  planPending: boolean;
  note: string | null;
  voidReason: string | null;
  items: Item[];
}
interface Data {
  party: { id: string; name: string; mobile: string | null; nationalId: string | null; code: number };
  asOrg: { id: string; name: string; selfPay: boolean } | null;
  totals: { contracts: number; open: number; total: string; installments: number; paidCount: number; leftCount: number; remaining: string; overdue: string; pending: number };
  contracts: Contract[];
  invoicePlans: { id: string; invoice: { id: string; number: number | null; date: string }; months: number; paidCount: number; remaining: string; overdue: string; items: { seq: number; dueDate: string; amount: string; paid: string; left: string; state: string }[] }[];
  orgs: (OrgLite & { months: number; monthsMin: number | null; monthsMax: number | null })[];
  can: { manage: boolean; settle: boolean; sell: boolean };
}

export default function PersonInstallments({ partyId, compact, embedded, onChanged }: { partyId: string; compact?: boolean; /** صفحه‌ی شخص: خطا (مثلاً حسابداری غیرداخلی) و «ندارد» نشان داده نمی‌شود */ embedded?: boolean; onChanged?: () => void }) {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showDone, setShowDone] = useState(false);
  const [create, setCreate] = useState(false);
  const load = useCallback(
    () =>
      api<Data>(`/api/admin/accounting/installment-orgs/people/${partyId}`)
        .then((x) => {
          setD(x);
          setError(null);
          // قراردادهای باز پیش‌فرض باز؛ اگر زیادند فقط اولی
          setExpanded((cur) => (cur.size ? cur : new Set(x.contracts.filter((c) => c.status === "ACTIVE").slice(0, compact ? 1 : 3).map((c) => c.id))));
        })
        .catch((e) => setError(e.message)),
    [partyId, compact],
  );
  useEffect(() => {
    load();
  }, [load]);
  const changed = () => {
    load();
    onChanged?.();
  };
  if (!d) return error ? (embedded ? null : <ErrorText>{error}</ErrorText>) : embedded ? null : <p className="text-xs text-gray-400">در حال بارگذاری…</p>;
  const t = d.totals;
  const live = d.contracts.filter((c) => c.status !== "VOID");
  const shown = showDone ? d.contracts : d.contracts.filter((c) => c.status === "ACTIVE");
  const canEdit = d.can.sell || d.can.settle || d.can.manage;
  const toggle = (id: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="space-y-3">
      {d.asOrg && (
        <Link href={`/admin/accounting/installment-orgs/${d.asOrg.id}`} className="flex items-center gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800 hover:underline dark:bg-indigo-500/10 dark:text-indigo-200">
          این شخص سازمان اقساط «{d.asOrg.name}» است — صفحه‌ی سازمان، ماه‌به‌ماه و کارمندانش ←
        </Link>
      )}
      {live.length > 0 || d.invoicePlans.length > 0 ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Mini label="خرید اقساطی" value={`${faNum(t.contracts)}${t.open ? ` (${faNum(t.open)} باز)` : ""}`} />
          <Mini label="قسط دریافت‌شده" value={`${faNum(t.paidCount)} از ${faNum(t.installments)}`} tone="green" />
          <Mini label="قسط مانده" value={faNum(t.leftCount)} />
          <Mini label="مبلغ مانده" value={formatAmount(B(t.remaining))} tone={B(t.remaining) > 0n ? "amber" : "green"} />
          <Mini label="معوق" value={formatAmount(B(t.overdue))} tone={B(t.overdue) > 0n ? "red" : undefined} />
        </div>
      ) : (
        !d.asOrg && !embedded && <p className="rounded-xl bg-gray-50 px-3 py-3 text-center text-xs text-gray-500 dark:bg-white/[0.03]">این شخص خرید اقساطی ندارد.</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && !d.asOrg && (
          <button onClick={() => setCreate(true)} className={btn.small}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> قسط‌بندی تازه
          </button>
        )}
        {d.contracts.some((c) => c.status !== "ACTIVE") && (
          <button onClick={() => setShowDone((x) => !x)} className={btn.small}>
            {showDone ? "فقط خریدهای باز" : `خریدهای تسویه‌شده هم (${faNum(d.contracts.filter((c) => c.status !== "ACTIVE").length)})`}
          </button>
        )}
        {t.pending > 0 && <Badge tone="amber">{faNum(t.pending)} خرید منتظر قسط‌بندی</Badge>}
      </div>

      {shown.map((c) => {
        const isOpen = expanded.has(c.id);
        return (
          <Card key={c.id} className={`overflow-hidden ${c.status === "VOID" ? "opacity-50" : ""}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <button onClick={() => toggle(c.id)} className="flex min-w-0 flex-1 items-center gap-2 text-right" aria-expanded={isOpen}>
                <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition ${isOpen ? "rotate-180" : ""}`} aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-black">
                    خرید {formatJalali(new Date(c.createdAt))} — {formatAmount(B(c.total))} تومان
                  </span>
                  <span className="block text-[11px] text-gray-500">
                    قسط {faNum(c.paidCount)} از {faNum(c.months)} دریافت شد · {c.leftCount ? `${faNum(c.leftCount)} قسط مانده` : "تسویه"}
                    {c.lastDue && ` · آخرین سررسید ${formatJalali(new Date(c.lastDue))}`}
                  </span>
                </span>
              </button>
              <Link href={`/admin/accounting/installment-orgs/${c.org.id}`} className="text-xs font-bold hover:underline" style={{ color: orgColor(c.org.color) }}>
                {c.org.name}
              </Link>
              {c.planPending && c.status === "ACTIVE" && <Badge tone="amber">منتظر قسط‌بندی</Badge>}
              <Badge tone={c.status === "DONE" ? "green" : c.status === "VOID" ? "red" : "blue"}>{STATUS_LABEL[c.status]}</Badge>
              <span className="text-left">
                <span className="block text-sm font-black tabular-nums">{B(c.remaining) > 0n ? formatAmount(B(c.remaining)) : "—"}</span>
                {B(c.overdue) > 0n && <span className="block text-[10px] font-bold text-red-600">معوق {formatAmount(B(c.overdue))}</span>}
              </span>
              <button onClick={() => setOpen(c.id)} className={`${btn.small} ${c.status === "ACTIVE" ? "!bg-emerald-50 !text-emerald-700 dark:!bg-emerald-500/10" : ""}`}>
                {c.status === "ACTIVE" ? (
                  <>
                    <Wallet className="h-3.5 w-3.5" aria-hidden /> دریافت / ویرایش
                  </>
                ) : (
                  "جزئیات"
                )}
              </button>
            </div>
            {isOpen && (
              <div className="overflow-x-auto border-t border-gray-100 dark:border-white/5">
                <table className="w-full min-w-[560px] text-xs">
                  <thead className="bg-gray-50 text-[10px] text-gray-500 dark:bg-white/5">
                    <tr>
                      <th className="px-3 py-1.5 text-right">قسط</th>
                      <th className="px-3 py-1.5 text-right">سررسید</th>
                      <th className="px-3 py-1.5 text-left">مبلغ قسط</th>
                      <th className="px-3 py-1.5 text-left">دریافت‌شده</th>
                      <th className="px-3 py-1.5 text-right">از کجا</th>
                      <th className="px-3 py-1.5 text-left">مانده</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                    {c.items.map((i) => {
                      const done = B(i.left) <= 0n;
                      return (
                        <tr key={i.id} className={done ? "text-gray-400" : ""}>
                          <td className="px-3 py-1.5 font-bold">
                            {faNum(i.seq)}
                            <span className="font-normal text-gray-400"> از {faNum(c.months)}</span>
                          </td>
                          <td className={`px-3 py-1.5 ${i.late ? "font-bold text-red-600" : ""}`}>{formatJalali(new Date(i.dueDate))}</td>
                          <td className="px-3 py-1.5 text-left tabular-nums">{formatAmount(B(i.amount))}</td>
                          <td className={`px-3 py-1.5 text-left tabular-nums ${done ? "text-emerald-600" : ""}`}>{B(i.paid) > 0n ? formatAmount(B(i.paid)) : "—"}</td>
                          <td className="px-3 py-1.5 text-[10px] text-gray-500">{i.sources.map((s) => s.label).join("، ") || "—"}</td>
                          <td className="px-3 py-1.5 text-left font-bold tabular-nums">{done ? <span className="text-emerald-600">✓</span> : formatAmount(B(i.left))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-gray-50 font-black dark:bg-white/5">
                    <tr>
                      <td className="px-3 py-1.5" colSpan={2}>
                        جمع {c.legacyRef && <span className="font-normal text-gray-400">· وب حساب کد {faNum(Number(c.legacyRef.split(":")[1] ?? 0))}</span>}
                      </td>
                      <td className="px-3 py-1.5 text-left tabular-nums">{formatAmount(B(c.net))}</td>
                      <td className="px-3 py-1.5 text-left tabular-nums text-emerald-600">{formatAmount(B(c.paid))}</td>
                      <td />
                      <td className="px-3 py-1.5 text-left tabular-nums">{formatAmount(B(c.remaining))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>
        );
      })}

      {d.invoicePlans.map((p) => (
        <Card key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <FileText className="h-4 w-4 text-gray-400" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black">اقساط فاکتور فروش {p.invoice.number ? faNum(p.invoice.number) : ""}</span>
            <span className="block text-[11px] text-gray-500">
              {formatJalali(new Date(p.invoice.date))} · قسط {faNum(p.paidCount)} از {faNum(p.months)} پرداخت شد
            </span>
          </span>
          <span className="text-left">
            <span className="block text-sm font-black tabular-nums">{B(p.remaining) > 0n ? formatAmount(B(p.remaining)) : "—"}</span>
            {B(p.overdue) > 0n && <span className="block text-[10px] font-bold text-red-600">معوق {formatAmount(B(p.overdue))}</span>}
          </span>
          <Link href={`/admin/accounting/invoices/${p.invoice.id}`} className={btn.small}>
            فاکتور و دریافت
          </Link>
        </Card>
      ))}

      {open && <ContractSheet id={open} onClose={() => setOpen(null)} onChanged={changed} />}
      {create && (
        <NewContractSheet
          party={d.party}
          orgs={d.orgs}
          onClose={() => setCreate(false)}
          onDone={(id) => {
            setCreate(false);
            changed();
            setExpanded((s) => new Set([...s, id]));
          }}
        />
      )}
    </div>
  );
}

/** پرونده در پنجره — از گزارش اقساط اشخاص و صفحه‌ی سازمان */
export function PersonSheet({ partyId, name, onClose, onChanged }: { partyId: string; name: string; onClose: () => void; onChanged?: () => void }) {
  return (
    <Sheet
      open
      onClose={onClose}
      wide
      help="accountingOrgPeople"
      title={
        <span className="flex flex-wrap items-center gap-2">
          اقساط {name}
          <Link href={`/admin/accounting/parties/${partyId}`} className="text-xs font-bold text-blue-600 hover:underline">
            صورت‌حساب کامل ←
          </Link>
        </span>
      }
    >
      <PersonInstallments partyId={partyId} compact onChanged={onChanged} />
    </Sheet>
  );
}

/** قسط‌بندی تازه برای یک شخص — بی صندوق و فاکتور (بخش ۹.۳) */
export function NewContractSheet({
  party,
  orgs,
  invoiceId,
  defaultAmount,
  onClose,
  onDone,
}: {
  party: { id: string; name: string };
  orgs: (OrgLite & { months?: number; monthsMin?: number | null; monthsMax?: number | null })[];
  invoiceId?: string | null;
  defaultAmount?: string;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const choices = orgs.filter((o) => o.isActive || o.selfPay);
  const [orgId, setOrgId] = useState("");
  const org = choices.find((o) => o.id === orgId);
  const [amount, setAmount] = useState(defaultAmount ?? "");
  const [months, setMonths] = useState(6);
  const [date, setDate] = useState("");
  const [firstDue, setFirstDue] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [allowCredit, setAllowCredit] = useState(false);
  const [needCredit, setNeedCredit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amt = B(amount);
  const fee = org && !org.selfPay ? (amt * BigInt(org.commissionBp) + 5_000n) / 10_000n : 0n;
  const each = months > 0 ? (amt - fee) / BigInt(months) : 0n;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ contract: { id: string } }>("/api/admin/accounting/installment-orgs/people", {
        method: "POST",
        json: { partyId: party.id, orgId, amount, months, date: date || null, firstDue: firstDue || null, invoiceId: invoiceId ?? null, employeeCode: employeeCode || null, note: note || null, pending, allowCredit },
      });
      onDone(r.contract.id);
    } catch (e) {
      const m = e instanceof Error ? e.message : "ثبت نشد";
      if (m.includes("با این حال ثبت شود")) setNeedCredit(true);
      setError(m);
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title={`قسط‌بندی تازه — ${party.name}`}
      help="accountingOrgPeople"
      footer={
        <button onClick={save} disabled={busy || !orgId || amt <= 0n} className={`${btn.primary} w-full`}>
          {busy ? "…" : amt > 0n && org ? `ثبت ${faNum(months)} قسط حدود ${formatAmount(each)} تومان` : "ثبت"}
        </button>
      }
    >
      <div className="space-y-3 text-sm">
        <Field label="سازمان (یا اقساط شخصی)">
          <select
            value={orgId}
            onChange={(e) => {
              setOrgId(e.target.value);
              const o = choices.find((x) => x.id === e.target.value);
              if (o?.months) setMonths(o.months);
            }}
            className={inputCls}
            autoFocus
          >
            <option value="">انتخاب کنید…</option>
            {choices.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.selfPay ? " — خود مشتری می‌پردازد" : o.commissionBp ? ` — پورسانت ${pct(o.commissionBp)}` : ""}
              </option>
            ))}
          </select>
        </Field>
        {org && (
          <p className="rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold leading-6 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
            {org.selfPay
              ? "اقساط شخصی: بدهی همین الان روی حساب مشتری است؛ فقط زمان‌بندی می‌شود و هر قسط را از خود مشتری دریافت می‌کنید."
              : `بدهی مشتری به حساب «${org.name}» می‌رود و ماه‌به‌ماه در فهرست و نامه‌ی همین سازمان می‌آید.${org.commissionBp ? ` پورسانت ${pct(org.commissionBp)} سازمان از مبلغ کم می‌شود.` : ""}`}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="مبلغ اقساطی (تومان)">
            <input value={amount ? formatAmount(B(amount)) : ""} onChange={(e) => setAmount(parseAmountInput(e.target.value))} inputMode="numeric" className={inputCls} />
          </Field>
          <Field label="تاریخ خرید" hint="خالی = امروز">
            <JalaliDatePicker value={date} onChange={setDate} placeholder="امروز" />
          </Field>
        </div>
        <Field label="تعداد قسط">
          <MonthsPicker min={1} max={12} value={Math.min(months, 12)} onChange={setMonths} color={org?.color} />
        </Field>
        <Field label="سررسید قسط اول" hint="خالی = طبق قاعده‌ی سازمان (معمولاً ماه بعد از خرید)">
          <JalaliDatePicker value={firstDue} onChange={setFirstDue} />
        </Field>
        {org && !org.selfPay && (
          <Field label="کد پرسنلی (اختیاری)">
            <input value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} className={inputCls} dir="ltr" />
          </Field>
        )}
        <Field label="توضیح">
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="مثلاً فاکتور ۲۴۹۴۶۴ وب حساب" />
        </Field>
        <label className="flex items-start gap-2 text-sm font-bold">
          <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} className="mt-1 h-4 w-4" />
          <span>
            تعداد قسط هنوز قطعی نیست (منتظر فهرست سازمان)
            <span className="block text-[11px] font-normal text-gray-500">برچسب «منتظر قسط‌بندی» می‌خورد تا بعداً با «قسط‌بندی» قطعی کنید.</span>
          </span>
        </label>
        {needCredit && (
          <label className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
            <input type="checkbox" checked={allowCredit} onChange={(e) => setAllowCredit(e.target.checked)} className="mt-1 h-4 w-4" />
            با این حال ثبت شود (فاکتور این خرید را جداگانه ثبت می‌کنم)
          </label>
        )}
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  );
}
