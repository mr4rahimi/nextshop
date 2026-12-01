"use client";

/**
 * اقساط سازمانی — صفحه‌ی یک سازمان: شاخص‌ها، ماه‌به‌ماه، مشتری‌ها، قراردادها، دریافت‌ها،
 * و «ثبت دریافت» ماهانه با تطبیق فایل اکسل سازمان. docs/plans/org-installments.md
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, BookOpen, CalendarClock, Download, FileSpreadsheet, FileText, Hourglass, Info, Pencil, Phone, Printer, Search, Upload, Users, Wallet } from "lucide-react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount, parseAmountInput } from "@/lib/accounting/money";
import { api, Badge, btn, Card, Chips, Empty, ErrorText, Field, inputCls, PageHeader, Sheet, Stat } from "../ui";
import { ADJ_LABEL, B, ContractSheet, Mini, OrgForm, Progress, STATUS_LABEL, Terms, orgColor, pct, periodFa, type Org } from "./shared";
import { LetterSheet } from "./OrgLetters";
import { PersonSheet } from "./PersonInstallments";

interface MonthRow {
  period: string;
  label: string;
  expected: string;
  paid: string;
  remaining: string;
  customers: number;
  state: "PAID" | "PARTIAL_LATE" | "LATE" | "CURRENT" | "UPCOMING";
}
interface CustomerRow {
  partyId: string;
  name: string;
  mobile: string | null;
  nationalId: string | null;
  employeeCode: string | null;
  contracts: number;
  total: string;
  net: string;
  paid: string;
  remaining: string;
  monthly: string;
  overdue: string;
  nextDue: string | null;
  lastBuy: string;
}
interface ContractRow {
  id: string;
  number: number;
  partyId: string;
  customerName: string;
  employeeCode: string | null;
  letterNo: string | null;
  total: string;
  commission: string;
  net: string;
  months: number;
  status: "ACTIVE" | "DONE" | "VOID";
  createdAt: string;
  paid: string;
  paidCount?: number;
  lastDue?: string | null;
  planPending?: boolean;
  voidReason: string | null;
  legacyRef: string | null;
}
interface SettlementRow {
  id: string;
  number: number;
  period: string;
  amount: string;
  fileName: string | null;
  note: string | null;
  createdByName: string;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string | null;
}
interface AgingRow {
  key: string;
  label: string;
  amount: string;
  people: { partyId: string; name: string; amount: string; oldest: string }[];
}
interface GapRow {
  id: string;
  partyId: string;
  name: string;
  expected: string;
  received: string;
  reason: string;
  reasonLabel: string;
  note: string | null;
  settlement: { id: string; number: number; period: string; createdAt: string };
  remaining: string;
  overdueNow: string;
}
interface AdjRow {
  id: string;
  number: number;
  kind: "RETURN" | "TRANSFER";
  gross: string;
  net: string;
  reason: string;
  createdByName: string;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string | null;
  posTicketId: string | null;
  newContractId: string | null;
  contract: { id: string; number: number; customerName: string };
}
interface LetterRow {
  id: string;
  number: number;
  period: string;
  date: string;
  totalGross: string;
  totalNet: string;
  overdue: string;
  people: number;
  createdByName: string;
  createdAt: string;
  voidedAt: string | null;
}
export const GAP_REASONS: Record<string, string> = {
  UNKNOWN: "نامشخص",
  LEAVE: "مرخصی بی‌حقوق",
  CAP: "سقف کسر حقوق پر بود",
  TRANSFER: "انتقال به اداره‌ی دیگر",
  QUIT: "ترک کار یا بازنشستگی",
  LATER: "ماه بعد کسر می‌شود",
  OTHER: "دیگر",
};
interface Data {
  org: Org;
  aging: AgingRow[];
  gaps: GapRow[];
  adjustments: AdjRow[];
  letters: LetterRow[];
  kpi: { debt: string; overdue: string; sales: string; commission: string; thisMonth: string; thisMonthPaid: string; customers: number; allCustomers: number; ledgerBalance: string; period: string };
  months: MonthRow[];
  customers: CustomerRow[];
  contracts: ContractRow[];
  settlements: SettlementRow[];
  treasuries: { id: string; name: string; kind: string }[];
  can: { manage: boolean; settle: boolean };
}
type Tab = "months" | "customers" | "contracts" | "settlements" | "gaps" | "letters" | "adjust";

const MONTH_STATE: Record<MonthRow["state"], { label: string; tone: "green" | "red" | "amber" | "blue" | "gray" }> = {
  PAID: { label: "رسید", tone: "green" },
  PARTIAL_LATE: { label: "ناقص — معوق", tone: "red" },
  LATE: { label: "معوق", tone: "red" },
  CURRENT: { label: "این ماه", tone: "amber" },
  UPCOMING: { label: "آینده", tone: "gray" },
};

export default function OrgDetail({ id }: { id: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("months");
  const [edit, setEdit] = useState(false);
  const [period, setPeriod] = useState<string | null>(null);
  const [settle, setSettle] = useState<string | null>(null);
  const [contract, setContract] = useState<string | null>(null);
  const [customer, setCustomer] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [letter, setLetter] = useState<{ period?: string; id?: string } | null>(null);
  const [agingOpen, setAgingOpen] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<Data>(`/api/admin/accounting/installment-orgs/${id}`)
        .then(setD)
        .catch((e) => setError(e.message)),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);

  const customers = useMemo(() => {
    const t = q.trim().replace(/[۰-۹]/g, (x) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(x)));
    if (!d || !t) return d?.customers ?? [];
    return d.customers.filter((c) => [c.name, c.mobile, c.nationalId, c.employeeCode].some((v) => v && v.includes(t)));
  }, [d, q]);

  if (!d) return error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">در حال بارگذاری…</p>;
  const o = d.org;
  const c = orgColor(o.color);
  const k = d.kpi;
  const firstOpen = d.months.find((m) => B(m.remaining) > 0n && m.period <= k.period)?.period ?? k.period;
  const pendingList = d.contracts.filter((x) => x.planPending && x.status === "ACTIVE");

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full" style={{ background: c }} />
            {o.name}
          </span>
        }
        help="accountingOrgInstallments"
        back={{ href: "/admin/accounting/installment-orgs", label: "اقساط سازمانی" }}
        desc={
          <span className="flex flex-wrap items-center gap-2">
            <Terms o={o} />
            {o.contactName && (
              <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                <Phone className="h-3 w-3" aria-hidden /> {o.contactName}
                {o.contactPhone && <span dir="ltr">{faNum(o.contactPhone)}</span>}
              </span>
            )}
            {o.contractNo && <span className="text-xs text-gray-500">قرارداد {o.contractNo}</span>}
          </span>
        }
        actions={
          <>
            <Link href={`/admin/accounting/installment-orgs/people?orgId=${o.id}`} className={btn.soft}>
              <Users className="h-4 w-4" aria-hidden /> اقساط اشخاص
            </Link>
            {!o.selfPay && (
              <Link href={`/admin/accounting/parties/${o.partyId}`} className={btn.soft} title="همه‌ی گردش حساب سازمان: فروش‌های اقساطی، دریافت‌ها و مانده">
                <BookOpen className="h-4 w-4" aria-hidden /> صورت‌حساب سازمان
              </Link>
            )}
            {d.can.settle && (
              <button onClick={() => setSettle(firstOpen)} className={btn.primary}>
                <Wallet className="h-4 w-4" aria-hidden /> {o.selfPay ? "دریافت قسط از مشتری" : "ثبت دریافت از سازمان"}
              </button>
            )}
            {!o.selfPay && (d.can.manage || d.can.settle) && (
              <button onClick={() => setLetter({ period: k.period })} className={btn.soft}>
                <FileText className="h-4 w-4" aria-hidden /> نامه‌ی {periodFa(k.period)}
              </button>
            )}
            {d.can.manage && !o.selfPay && (
              <button onClick={() => setEdit(true)} className={btn.soft}>
                <Pencil className="h-4 w-4" aria-hidden /> شرایط
              </button>
            )}
          </>
        }
      />
      {o.selfPay && (
        <p className="rounded-xl bg-indigo-50 px-3 py-2 text-xs font-bold leading-6 text-indigo-800 dark:bg-indigo-500/10 dark:text-indigo-200">
          اقساط شخصی منتقل‌شده از وب حساب: سازمانی در کار نیست و هر مشتری قسطش را خودش می‌پردازد (طلب روی حساب خود مشتری است). دریافت هر نفر را جدا ثبت کنید. این گروه در صندوق انتخاب نمی‌شود؛ فروش قسطی شخصی تازه با «اقساط» صفحه‌ی فاکتور فروش است.
        </p>
      )}
      {!o.isActive && <p className="rounded-xl bg-gray-100 px-3 py-2 text-xs font-bold text-gray-600 dark:bg-white/5">این سازمان غیرفعال است و در صندوق دیده نمی‌شود؛ اقساط قبلی سر جایشان هستند.</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="بدهی کل سازمان" value={formatAmount(B(k.debt))} tone="blue" />
        <Stat label={`قسط ${periodFa(k.period)}`} value={formatAmount(B(k.thisMonth))} sub={B(k.thisMonth) > 0n ? `رسیده ${formatAmount(B(k.thisMonthPaid))}` : undefined} />
        <Stat label="معوق ماه‌های قبل" value={formatAmount(B(k.overdue))} tone={B(k.overdue) > 0n ? "red" : "gray"} />
        <Stat label="فروش اقساطی" value={formatAmount(B(k.sales))} sub={`پورسانت ${formatAmount(B(k.commission))}`} />
        <Stat label="مشتری با قسط باز" value={faNum(k.customers)} sub={`از ${faNum(k.allCustomers)} مشتری`} />
      </div>
      {B(k.ledgerBalance) !== B(k.debt) && (
        <p className="flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4" aria-hidden /> مانده‌ی حساب سازمان در دفتر ({formatAmount(B(k.ledgerBalance))}) با بدهی اقساط فرق دارد — احتمالاً دریافت یا سندی دستی به نام سازمان ثبت شده.
        </p>
      )}

      {pendingList.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/60 p-4 dark:border-amber-500/20 dark:bg-amber-500/5">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <CalendarClock className="h-4 w-4 text-amber-600" aria-hidden />
            <p className="text-sm font-black text-amber-900 dark:text-amber-200">{faNum(pendingList.length)} خرید منتظر قسط‌بندی</p>
            <span className="text-[11px] text-amber-800/80 dark:text-amber-200/70">تعداد قسطشان هنوز قطعی نیست؛ وقتی فهرست سازمان رسید روی هر کدام بزنید و «قسط‌بندی» کنید.</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {pendingList.map((x) => (
              <button key={x.id} onClick={() => setContract(x.id)} className="rounded-lg border border-amber-200 bg-white px-2.5 py-1 text-xs font-bold text-amber-900 hover:shadow dark:border-amber-500/20 dark:bg-white/5 dark:text-amber-100">
                {x.customerName} · {formatAmount(B(x.total))} · {formatJalali(new Date(x.createdAt))}
              </button>
            ))}
          </div>
        </Card>
      )}

      {d.aging.some((a) => B(a.amount) > 0n) && (
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2">
            <Hourglass className="h-4 w-4 text-rose-500" aria-hidden />
            <p className="text-sm font-black">سن بدهی معوق</p>
            <span className="text-[11px] text-gray-500">روزهای گذشته از سررسید قسط‌های دریافت‌نشده — روی هر دسته بزنید</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {d.aging.map((a, i) => {
              const tones = ["border-amber-200 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200", "border-orange-200 bg-orange-50 text-orange-800 dark:bg-orange-500/10 dark:text-orange-200", "border-rose-200 bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-200", "border-red-300 bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200"];
              const total = d.aging.reduce((s, x) => s + B(x.amount), 0n);
              return (
                <button key={a.key} onClick={() => B(a.amount) > 0n && setAgingOpen(a.key)} disabled={B(a.amount) === 0n} className={`rounded-xl border p-3 text-right transition enabled:hover:shadow disabled:opacity-40 dark:border-white/10 ${tones[i]}`}>
                  <p className="text-[11px] font-bold">{a.label}</p>
                  <p className="text-lg font-black tabular-nums">{formatAmount(B(a.amount))}</p>
                  <p className="text-[10px] font-bold opacity-80">
                    {faNum(a.people.length)} نفر{total > 0n ? ` · ${faNum(Number((B(a.amount) * 100n) / total))}٪` : ""}
                  </p>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      <Chips
        value={tab}
        onChange={setTab}
        options={[
          { value: "months", label: "ماه‌به‌ماه", count: d.months.length },
          { value: "customers", label: "مشتری‌ها", count: d.customers.length },
          { value: "contracts", label: "خریدها", count: d.contracts.length },
          { value: "settlements", label: "دریافت‌ها", count: d.settlements.filter((s) => !s.voidedAt).length },
          ...(o.selfPay ? [] : [{ value: "gaps" as const, label: "کسری‌ها", count: d.gaps.length }, { value: "letters" as const, label: "نامه‌ها", count: d.letters.filter((l) => !l.voidedAt).length }]),
          ...(d.adjustments.length ? [{ value: "adjust" as const, label: "مرجوعی و انتقال", count: d.adjustments.filter((a) => !a.voidedAt).length }] : []),
        ]}
      />

      {tab === "months" &&
        (d.months.length ? (
          <Card className="overflow-hidden">
            <div className="divide-y divide-gray-100 dark:divide-white/5">
              {d.months.map((m) => {
                const st = MONTH_STATE[m.state];
                return (
                  <div key={m.period} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${m.period === k.period ? "bg-amber-50/50 dark:bg-amber-500/5" : ""}`}>
                    <div className="w-28 shrink-0">
                      <p className="text-sm font-black">{m.label}</p>
                      <p className="text-[11px] text-gray-500">{faNum(m.customers)} نفر</p>
                    </div>
                    <div className="min-w-[10rem] flex-1 space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-gray-500">
                          {formatAmount(B(m.paid))} از {formatAmount(B(m.expected))}
                        </span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </div>
                      <Progress value={B(m.paid)} total={B(m.expected)} color={m.state === "LATE" || m.state === "PARTIAL_LATE" ? "#dc2626" : c} />
                    </div>
                    <div className="w-28 text-left">
                      <p className="text-[11px] text-gray-500">مانده</p>
                      <p className={`text-sm font-black tabular-nums ${B(m.remaining) > 0n && m.period < k.period ? "text-red-600" : ""}`}>{formatAmount(B(m.remaining))}</p>
                    </div>
                    <div className="flex gap-1.5">
                      <button onClick={() => setPeriod(m.period)} className={btn.small}>
                        فهرست
                      </button>
                      {!o.selfPay && B(m.remaining) > 0n && (d.can.manage || d.can.settle) && (
                        <button onClick={() => setLetter({ period: m.period })} className={btn.small}>
                          نامه
                        </button>
                      )}
                      {d.can.settle && B(m.remaining) > 0n && (
                        <button onClick={() => setSettle(m.period)} className={`${btn.small} !bg-emerald-50 !text-emerald-700 dark:!bg-emerald-500/10`}>
                          ثبت دریافت
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        ) : (
          <Empty title="هنوز خرید اقساطی ثبت نشده" desc="در صندوق یا فاکتور فروش روش پرداخت «اقساط» را بزنید و همین سازمان را انتخاب کنید." />
        ))}

      {tab === "customers" && (
        <div className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="نام، موبایل، کد ملی یا پرسنلی" className={`${inputCls} pr-9`} />
          </div>
          {customers.length ? (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-white/5">
                  <tr>
                    <th className="px-3 py-2 text-right">مشتری</th>
                    <th className="px-3 py-2 text-left">خرید</th>
                    <th className="px-3 py-2 text-left">قسط این ماه</th>
                    <th className="px-3 py-2 text-right">پیشرفت</th>
                    <th className="px-3 py-2 text-left">مانده</th>
                    <th className="px-3 py-2 text-right">قسط بعدی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                  {customers.map((x) => (
                    <tr key={x.partyId} onClick={() => setCustomer(x.partyId)} className="cursor-pointer hover:bg-gray-50 dark:hover:bg-white/5">
                      <td className="px-3 py-2.5">
                        <p className="font-black text-blue-700 dark:text-blue-300">{x.name}</p>
                        <p className="text-[11px] text-gray-500">
                          {x.employeeCode && `پرسنلی ${faNum(x.employeeCode)} · `}
                          {x.mobile ? <span dir="ltr">{faNum(x.mobile)}</span> : "بی موبایل"}
                          {x.contracts > 1 && ` · ${faNum(x.contracts)} خرید`}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-left tabular-nums">{formatAmount(B(x.total))}</td>
                      <td className="px-3 py-2.5 text-left font-bold tabular-nums">{B(x.monthly) > 0n ? formatAmount(B(x.monthly)) : "—"}</td>
                      <td className="w-40 px-3 py-2.5">
                        <Progress value={B(x.paid)} total={B(x.net)} color={c} />
                        <p className="mt-0.5 text-[10px] text-gray-400">{formatAmount(B(x.paid))} از {formatAmount(B(x.net))}</p>
                      </td>
                      <td className="px-3 py-2.5 text-left">
                        <p className="font-black tabular-nums">{B(x.remaining) > 0n ? formatAmount(B(x.remaining)) : <span className="text-emerald-600">تسویه</span>}</p>
                        {B(x.overdue) > 0n && <p className="text-[10px] font-bold text-red-600">معوق {formatAmount(B(x.overdue))}</p>}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-500">{x.nextDue ? formatJalali(new Date(x.nextDue)) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : (
            <Empty title={q ? "کسی پیدا نشد" : "هنوز مشتری‌ای نیست"} />
          )}
        </div>
      )}

      {tab === "contracts" &&
        (d.contracts.length ? (
          <Card className="divide-y divide-gray-100 dark:divide-white/5">
            {d.contracts.map((x) => (
              <button key={x.id} onClick={() => setContract(x.id)} className={`flex w-full flex-wrap items-center gap-3 px-4 py-3 text-right hover:bg-gray-50 dark:hover:bg-white/5 ${x.status === "VOID" ? "opacity-50" : ""}`}>
                <span className="w-14 text-sm font-black tabular-nums text-gray-400">{faNum(x.number)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-black">{x.customerName}</span>
                  <span className="block text-[11px] text-gray-500">
                    {formatJalali(new Date(x.createdAt))} · {x.paidCount !== undefined ? `قسط ${faNum(x.paidCount)} از ${faNum(x.months)} دریافت شد` : `${faNum(x.months)} قسط`}
                    {x.lastDue && x.status === "ACTIVE" && ` · تا ${formatJalali(new Date(x.lastDue))}`}
                    {x.employeeCode && ` · پرسنلی ${faNum(x.employeeCode)}`}
                    {x.letterNo && ` · معرفی‌نامه ${x.letterNo}`}
                    {x.legacyRef && ` · وب حساب ${faNum(Number(x.legacyRef.split(":")[1] ?? 0))}`}
                  </span>
                </span>
                <span className="text-left">
                  <span className="block font-black tabular-nums">{formatAmount(B(x.total))}</span>
                  <span className="block text-[10px] text-gray-400">دریافت {formatAmount(B(x.paid))} از {formatAmount(B(x.net))}</span>
                </span>
                {x.planPending && x.status === "ACTIVE" && <Badge tone="amber">منتظر قسط‌بندی</Badge>}
                <Badge tone={x.status === "DONE" ? "green" : x.status === "VOID" ? "red" : "blue"}>{STATUS_LABEL[x.status]}</Badge>
              </button>
            ))}
          </Card>
        ) : (
          <Empty title="هنوز خریدی نیست" />
        ))}

      {tab === "settlements" &&
        (d.settlements.length ? (
          <Card className="divide-y divide-gray-100 dark:divide-white/5">
            {d.settlements.map((s) => (
              <SettlementLine key={s.id} s={s} orgId={id} canVoid={d.can.settle} onChanged={load} />
            ))}
          </Card>
        ) : (
          <Empty title="هنوز دریافتی از سازمان ثبت نشده" desc="هر ماه که سازمان واریز کرد، «ثبت دریافت از سازمان» را بزنید." />
        ))}

      {tab === "gaps" &&
        (d.gaps.length ? (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-right">ماه</th>
                  <th className="px-3 py-2 text-right">مشتری</th>
                  <th className="px-3 py-2 text-left">قابل دریافت</th>
                  <th className="px-3 py-2 text-left">رسید</th>
                  <th className="px-3 py-2 text-left">کسری</th>
                  <th className="px-3 py-2 text-right">دلیل</th>
                  <th className="px-3 py-2 text-left">معوق امروز</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                {d.gaps.map((g) => (
                  <tr key={g.id} onClick={() => setCustomer(g.partyId)} className="cursor-pointer hover:bg-gray-50 dark:hover:bg-white/5">
                    <td className="px-3 py-2 text-xs">
                      <p className="font-bold">{periodFa(g.settlement.period)}</p>
                      <p className="text-[10px] text-gray-400">دریافت {faNum(g.settlement.number)}</p>
                    </td>
                    <td className="px-3 py-2 font-bold">{g.name}</td>
                    <td className="px-3 py-2 text-left tabular-nums text-gray-500">{formatAmount(B(g.expected))}</td>
                    <td className="px-3 py-2 text-left tabular-nums text-emerald-600">{B(g.received) > 0n ? formatAmount(B(g.received)) : "—"}</td>
                    <td className="px-3 py-2 text-left font-black tabular-nums text-red-600">{formatAmount(B(g.expected) - B(g.received))}</td>
                    <td className="px-3 py-2 text-xs">
                      <Badge tone={g.reason === "UNKNOWN" ? "gray" : g.reason === "QUIT" ? "red" : "amber"}>{g.reasonLabel}</Badge>
                      {g.note && <span className="mr-1 text-[11px] text-gray-500">{g.note}</span>}
                    </td>
                    <td className="px-3 py-2 text-left tabular-nums">{B(g.overdueNow) > 0n ? <span className="font-bold text-red-600">{formatAmount(B(g.overdueNow))}</span> : <span className="text-emerald-600">جبران شد</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-gray-100 px-4 py-2 text-[11px] text-gray-500 dark:border-white/5">
              کسری خودبه‌خود در فهرست و نامه‌ی ماه بعد به‌عنوان «معوق» می‌آید. برای کسی که از سازمان رفته، از پنجره‌ی قراردادش «انتقال مانده به خود مشتری» را بزنید.
            </p>
          </Card>
        ) : (
          <Empty title="کسری‌ای ثبت نشده" desc="وقتی سازمان برای کسی کمتر از قابل دریافت واریز کند، هنگام ثبت دریافت دلیلش را می‌پرسیم و این‌جا می‌آید." />
        ))}

      {tab === "letters" &&
        (d.letters.length ? (
          <Card className="divide-y divide-gray-100 dark:divide-white/5">
            {d.letters.map((l) => (
              <div key={l.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${l.voidedAt ? "opacity-50" : ""}`}>
                <span className="w-14 text-sm font-black tabular-nums text-gray-400">{faNum(l.number)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-black">نامه‌ی اقساط {periodFa(l.period)}</span>
                  <span className="block text-[11px] text-gray-500">
                    {formatJalali(new Date(l.date))} · {faNum(l.people)} نفر · {l.createdByName}
                    {B(l.overdue) > 0n && ` · معوق ${formatAmount(B(l.overdue))}`}
                    {l.voidedAt && " · باطل"}
                  </span>
                </span>
                <span className="font-black tabular-nums">{formatAmount(B(l.totalGross))}</span>
                <a href={`/admin/accounting/installment-orgs/letters/${l.id}/print`} target="_blank" rel="noreferrer" className={btn.small}>
                  <Printer className="h-3.5 w-3.5" aria-hidden /> چاپ
                </a>
                {!l.voidedAt && (d.can.manage || d.can.settle) && (
                  <button onClick={() => setLetter({ id: l.id })} className={btn.small}>
                    ویرایش
                  </button>
                )}
              </div>
            ))}
          </Card>
        ) : (
          <Empty title="هنوز نامه‌ای ساخته نشده" desc={`دکمه‌ی «نامه‌ی ${periodFa(k.period)}» بالای صفحه را بزنید؛ متن و جدول خودکار آماده می‌شود.`} />
        ))}

      {tab === "adjust" && (
        <Card className="divide-y divide-gray-100 dark:divide-white/5">
          {d.adjustments.map((a) => (
            <button key={a.id} onClick={() => setContract(a.contract.id)} className={`flex w-full flex-wrap items-center gap-3 px-4 py-3 text-right hover:bg-gray-50 dark:hover:bg-white/5 ${a.voidedAt ? "opacity-50" : ""}`}>
              <Badge tone={a.kind === "RETURN" ? "amber" : "blue"}>{ADJ_LABEL[a.kind]}</Badge>
              <span className="min-w-0 flex-1">
                <span className="block font-black">
                  {a.contract.customerName} — قرارداد {faNum(a.contract.number)}
                </span>
                <span className="block text-[11px] text-gray-500">
                  {formatJalali(new Date(a.createdAt))} · {a.createdByName} · {a.reason}
                  {a.posTicketId && " · از صندوق"}
                  {a.voidedAt && ` · باطل: ${a.voidReason}`}
                </span>
              </span>
              <span className="text-left">
                <span className="block font-black tabular-nums">{formatAmount(B(a.gross))}</span>
                <span className="block text-[10px] text-gray-400">سهم سازمان {formatAmount(B(a.net))}</span>
              </span>
            </button>
          ))}
        </Card>
      )}

      {agingOpen && (
        <Sheet open onClose={() => setAgingOpen(null)} title={`معوق ${d.aging.find((a) => a.key === agingOpen)?.label ?? ""}`}>
          <div className="space-y-1.5">
            {(d.aging.find((a) => a.key === agingOpen)?.people ?? []).map((p) => (
              <button key={p.partyId} onClick={() => setCustomer(p.partyId)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-gray-100 px-3 py-2 text-right hover:bg-gray-50 dark:border-white/5 dark:hover:bg-white/5">
                <span>
                  <span className="block text-sm font-black">{p.name}</span>
                  <span className="block text-[11px] text-gray-500">قدیمی‌ترین سررسید {formatJalali(new Date(p.oldest))}</span>
                </span>
                <span className="font-black tabular-nums text-red-600">{formatAmount(B(p.amount))}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {letter && (
        <LetterSheet
          orgId={id}
          period={letter.period}
          letterId={letter.id}
          canSettings={d.can.manage}
          onClose={() => setLetter(null)}
          onSaved={() => {
            setLetter(null);
            setTab("letters");
            load();
          }}
        />
      )}
      {edit && (
        <OrgForm
          org={o}
          onClose={() => setEdit(false)}
          onSaved={() => {
            setEdit(false);
            load();
          }}
        />
      )}
      {period && <PeriodSheet orgId={id} period={period} canSettle={d.can.settle} onSettle={() => (setSettle(period), setPeriod(null))} onClose={() => setPeriod(null)} onPerson={setCustomer} />}
      {settle && (
        <SettleSheet
          orgId={id}
          org={o}
          months={d.months}
          initialPeriod={settle}
          treasuries={d.treasuries}
          onClose={() => setSettle(null)}
          onDone={() => {
            setSettle(null);
            setTab("settlements");
            load();
          }}
        />
      )}
      {customer && <PersonSheet partyId={customer} name={d.customers.find((x) => x.partyId === customer)?.name ?? "مشتری"} onClose={() => setCustomer(null)} onChanged={load} />}
      {contract && <ContractSheet id={contract} onClose={() => setContract(null)} onChanged={load} />}
    </div>
  );
}

function SettlementLine({ s, orgId, canVoid, onChanged }: { s: SettlementRow; orgId: string; canVoid: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function voidIt() {
    const reason = window.prompt(`دریافت ${faNum(s.number)} (${periodFa(s.period)}، ${formatAmount(B(s.amount))} تومان) باطل شود؟ قسط‌ها دوباره باز می‌شوند. دلیل؟`);
    if (!reason) return;
    setBusy(true);
    try {
      await api(`/api/admin/accounting/installment-orgs/${orgId}/settlements/${s.id}`, { method: "POST", json: { reason } });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
      setBusy(false);
    }
  }
  return (
    <div className={`flex flex-wrap items-center gap-3 px-4 py-3 ${s.voidedAt ? "opacity-50" : ""}`}>
      <span className="w-14 text-sm font-black tabular-nums text-gray-400">{faNum(s.number)}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-black">اقساط {periodFa(s.period)}</span>
        <span className="block text-[11px] text-gray-500">
          {formatJalali(new Date(s.createdAt))} · {s.createdByName}
          {s.fileName && ` · ${s.fileName}`}
          {s.note && ` · ${s.note}`}
        </span>
        {s.voidedAt && <span className="block text-[11px] font-bold text-red-600">باطل شد: {s.voidReason}</span>}
        <ErrorText>{error}</ErrorText>
      </span>
      <span className={`font-black tabular-nums ${s.voidedAt ? "line-through" : "text-emerald-600"}`}>{formatAmount(B(s.amount))}</span>
      {canVoid && !s.voidedAt && (
        <button onClick={voidIt} disabled={busy} className={`${btn.small} !text-red-600`}>
          ابطال
        </button>
      )}
    </div>
  );
}

// ── فهرست یک ماه ─────────────────────────────────────────────────────────

interface Part {
  contractId: string;
  contract: number;
  seq: number;
  months: number;
  dueDate: string;
  amount: string;
  paid: string;
  legacyPaid: string;
  legacyPaidAt: string | null;
  receipts: { number: number; date: string }[];
  pending: boolean;
}
interface PeriodData {
  period: string;
  label: string;
  rows: { partyId: string; name: string; mobile: string | null; nationalId: string | null; employeeCode: string | null; due: string; dueGross: string; duePaid: string; overdue: string; overdueCount: number; remaining: string; toPay: string; contracts: number[]; parts: Part[] }[];
  total: string;
  totalGross: string;
  toPay: string;
  paid: string;
}

/** «قسط ۳ از ۶» هر قسط این ماه + اینکه قبلاً از کجا دریافت شده */
function partText(p: Part) {
  return `قسط ${faNum(p.seq)} از ${faNum(p.months)}${p.pending ? " (منتظر قسط‌بندی)" : ""}`;
}
function paidFrom(p: Part) {
  const out: string[] = [];
  if (B(p.legacyPaid) > 0n) out.push(`وب حساب${p.legacyPaidAt ? ` ${formatJalali(new Date(p.legacyPaidAt))}` : ""}`);
  for (const r of p.receipts) out.push(`دریافت ${faNum(r.number)} (${formatJalali(new Date(r.date))})`);
  return out.join("، ");
}

function PeriodSheet({ orgId, period, canSettle, onSettle, onClose, onPerson }: { orgId: string; period: string; canSettle: boolean; onSettle: () => void; onClose: () => void; onPerson: (partyId: string) => void }) {
  const [d, setD] = useState<PeriodData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<PeriodData>(`/api/admin/accounting/installment-orgs/${orgId}/period?period=${period}`)
      .then(setD)
      .catch((e) => setError(e.message));
  }, [orgId, period]);
  return (
    <Sheet
      open
      onClose={onClose}
      title={`فهرست اقساط ${periodFa(period)}`}
      help="accountingOrgInstallments"
      wide
      footer={
        <div className="flex flex-wrap gap-2">
          <a href={`/api/admin/accounting/installment-orgs/${orgId}/period?period=${period}&format=xlsx`} className={btn.soft}>
            <Download className="h-4 w-4" aria-hidden /> اکسل برای سازمان
          </a>
          {canSettle && d && B(d.toPay) > 0n && (
            <button onClick={onSettle} className={btn.primary}>
              <Wallet className="h-4 w-4" aria-hidden /> ثبت دریافت این ماه
            </button>
          )}
        </div>
      }
    >
      {!d ? (
        error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">…</p>
      ) : (
        <div className="space-y-3">
          <p className="flex gap-2 rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold leading-6 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
            <Info className="mt-1 h-4 w-4 shrink-0" aria-hidden />
            <span>
              این فهرست فقط نمایش است و چیزی ثبت نمی‌کند. برچسب سبز «دریافت شد» یعنی قسط این ماهِ آن نفر <b>قبلاً</b> ثبت شده — یا در وب حساب پیش از انتقال (با تاریخش؛ سازمان گاهی قسط ماه بعد را زودتر می‌دهد) یا با یک «دریافت» در همین پنل. سیستم هیچ قسطی را خودش دریافت‌شده نمی‌زند؛ دریافت تازه را با «ثبت دریافت این ماه» بزنید.
            </span>
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Mini label="کسر از حقوق کارمندان" value={formatAmount(B(d.totalGross))} />
            <Mini label="قسط این ماه (سهم فروشگاه)" value={formatAmount(B(d.total))} />
            <Mini label="قبلاً دریافت‌شده" value={formatAmount(B(d.paid))} tone="green" />
            <Mini label="مانده‌ی قابل دریافت (با معوق)" value={formatAmount(B(d.toPay))} tone={B(d.toPay) > 0n ? "amber" : "green"} />
          </div>
          <div className="overflow-x-auto rounded-xl border border-gray-100 dark:border-white/5">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-right">مشتری</th>
                  <th className="px-3 py-2 text-left">کسر از حقوق</th>
                  <th className="px-3 py-2 text-left">قسط این ماه</th>
                  <th className="px-3 py-2 text-right">وضع قسط این ماه</th>
                  <th className="px-3 py-2 text-left">معوق ماه‌های قبل</th>
                  <th className="px-3 py-2 text-left">مانده‌ی قابل دریافت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                {d.rows.map((r) => {
                  const due = B(r.due);
                  const got = B(r.duePaid);
                  return (
                    <tr key={r.partyId} className="align-top">
                      <td className="px-3 py-2">
                        <button onClick={() => onPerson(r.partyId)} className="text-right font-bold text-blue-700 hover:underline dark:text-blue-300">
                          {r.name}
                        </button>
                        <p className="text-[10px] text-gray-500">
                          {r.parts.map(partText).join(" · ")}
                          {r.employeeCode && ` · پرسنلی ${faNum(r.employeeCode)}`}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-left tabular-nums text-gray-500">{due > 0n ? formatAmount(B(r.dueGross)) : "—"}</td>
                      <td className="px-3 py-2 text-left tabular-nums">{due > 0n ? formatAmount(due) : "—"}</td>
                      <td className="px-3 py-2 text-xs">
                        {due === 0n ? (
                          <span className="text-gray-400">قسط این ماه ندارد</span>
                        ) : got >= due ? (
                          <>
                            <Badge tone="green">دریافت شد</Badge>
                            <span className="mt-0.5 block text-[10px] text-gray-500">{r.parts.map(paidFrom).filter(Boolean).join("، ")}</span>
                          </>
                        ) : got > 0n ? (
                          <>
                            <Badge tone="amber">بخشی: {formatAmount(got)}</Badge>
                            <span className="mt-0.5 block text-[10px] text-gray-500">{r.parts.map(paidFrom).filter(Boolean).join("، ")}</span>
                          </>
                        ) : (
                          <Badge>هنوز دریافت نشده</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-left tabular-nums text-red-600">
                        {B(r.overdue) > 0n ? (
                          <>
                            {formatAmount(B(r.overdue))}
                            <span className="block text-[10px]">{faNum(r.overdueCount)} قسط</span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-3 py-2 text-left font-black tabular-nums">{B(r.toPay) > 0n ? formatAmount(B(r.toPay)) : <span className="text-xs font-bold text-emerald-600">چیزی نمانده</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Sheet>
  );
}

// ── ثبت دریافت ماهانه ─────────────────────────────────────────────────────

interface MatchData {
  fileName: string;
  rows: { line: number; text: string; amount: string; partyId: string | null; name: string | null; by: string | null }[];
  total: string;
  unmatched: number;
  perParty: { partyId: string; amount: string; expected: string }[];
  missing: { partyId: string; name: string; toPay: string }[];
}

function SettleSheet({
  orgId,
  org,
  months,
  initialPeriod,
  treasuries,
  onClose,
  onDone,
}: {
  orgId: string;
  org: Org;
  months: MonthRow[];
  initialPeriod: string;
  treasuries: { id: string; name: string; kind: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [list, setList] = useState<PeriodData | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [match, setMatch] = useState<MatchData | null>(null);
  const [gross, setGross] = useState(false);
  const [treasuryId, setTreasuryId] = useState(treasuries.find((t) => t.kind === "BANK")?.id ?? treasuries[0]?.id ?? "");
  const [date, setDate] = useState("");
  const [tracking, setTracking] = useState("");
  const [note, setNote] = useState("");
  const [why, setWhy] = useState<Record<string, string>>({});
  /** «کسر نشد»: سازمان برای این نفر چیزی نفرستاده و می‌خواهیم کسری با دلیل ثبت شود */
  const [missed, setMissed] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<PeriodData>(`/api/admin/accounting/installment-orgs/${orgId}/period?period=${period}`)
      .then((d) => {
        if (!live) return;
        setList(d);
        // هیچ ردیفی پیش‌فرض پر نیست — فقط کسانی که در فهرست پرداختی سازمان آمده‌اند تیک می‌خورند (بخش ۹.۶)
        setAmounts({});
        setMissed({});
        setMatch(null);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [orgId, period]);

  const net = (v: bigint) => (gross ? v - (v * BigInt(org.commissionBp) + 5_000n) / 10_000n : v);
  function applyMatch(m: MatchData, g: boolean) {
    const conv = (v: bigint) => (g ? v - (v * BigInt(org.commissionBp) + 5_000n) / 10_000n : v);
    const next: Record<string, string> = Object.fromEntries((list?.rows ?? []).map((r) => [r.partyId, ""]));
    for (const p of m.perParty) next[p.partyId] = conv(B(p.amount)).toString();
    setAmounts(next);
  }
  async function upload(file: File) {
    setError(null);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("period", period);
    try {
      const r = await fetch(`/api/admin/accounting/installment-orgs/${orgId}/match`, { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "فایل خوانده نشد");
      setMatch(j);
      applyMatch(j, gross);
    } catch (e) {
      setError(e instanceof Error ? e.message : "فایل خوانده نشد");
    }
  }

  // ردیف‌ها: مشتری‌های این ماه + کسانی که در فایل آمده‌اند ولی قسط این ماه ندارند (پیش‌پرداخت)
  const extra = (match?.perParty ?? []).filter((p) => !list?.rows.some((r) => r.partyId === p.partyId));
  const total = Object.values(amounts).reduce((s, v) => s + B(v || "0"), 0n);
  const expected = B(list?.toPay ?? "0");
  // قابل دریافتِ همان‌هایی که تیک خورده‌اند — مقایسه با مبلغ ثبت‌شده
  const picked = (list?.rows ?? []).filter((r) => B(amounts[r.partyId] || "0") > 0n).reduce((x, r) => x + B(r.toPay), 0n);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/accounting/installment-orgs/${orgId}/settlements`, {
        method: "POST",
        json: {
          period,
          treasuryId,
          date: date || null,
          trackingCode: tracking || null,
          note: note || null,
          fileName: match?.fileName ?? null,
          rows: Object.entries(amounts)
            .filter(([, v]) => B(v || "0") > 0n)
            .map(([partyId, amount]) => ({ partyId, amount })),
          // کسری فقط برای «کسر نشد»ها و مبلغ کمتر از قابل دریافت — بقیه در این دریافت نیستند
          gaps: (list?.rows ?? [])
            .filter((r) => missed[r.partyId] || (B(amounts[r.partyId] || "0") > 0n && B(amounts[r.partyId] || "0") < B(r.toPay)))
            .map((r) => ({ partyId: r.partyId, reason: why[r.partyId] ?? "UNKNOWN" })),
        },
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ثبت نشد");
      setBusy(false);
    }
  }
  const periods = [...new Set([...months.map((m) => m.period), initialPeriod])].sort();

  return (
    <Sheet
      open
      onClose={onClose}
      title={`ثبت دریافت از ${org.name}`}
      help="accountingOrgInstallments"
      wide
      footer={
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={save} disabled={busy || total <= 0n || !treasuryId} className={btn.primary}>
            {busy ? "در حال ثبت…" : `ثبت دریافت ${formatAmount(total)} تومان`}
          </button>
          {total > 0n && list && total !== picked && (
            <span className={`text-xs font-bold ${total > picked ? "text-blue-600" : "text-amber-600"}`}>
              {total > picked ? `${formatAmount(total - picked)} بیشتر از قابل دریافتِ تیک‌خورده‌ها (روی قسط‌های بعدی می‌نشیند)` : `${formatAmount(picked - total)} کمتر از قابل دریافتِ تیک‌خورده‌ها`}
            </span>
          )}
          {total === 0n && <span className="text-xs text-gray-500">هنوز کسی تیک نخورده</span>}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="ماه">
            <select value={period} onChange={(e) => setPeriod(e.target.value)} className={inputCls}>
              {periods.map((p) => (
                <option key={p} value={p}>
                  {periodFa(p)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="واریز به">
            <select value={treasuryId} onChange={(e) => setTreasuryId(e.target.value)} className={inputCls}>
              {treasuries.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="تاریخ واریز">
            <JalaliDatePicker value={date} onChange={(v: string) => setDate(v)} placeholder="امروز" />
          </Field>
          <Field label="شماره‌ی پیگیری">
            <input value={tracking} onChange={(e) => setTracking(e.target.value)} className={inputCls} dir="ltr" />
          </Field>
        </div>

        <div className="rounded-2xl border-2 border-dashed border-gray-200 p-4 dark:border-white/10">
          <div className="flex flex-wrap items-center gap-3">
            <FileSpreadsheet className="h-8 w-8 text-emerald-600" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black">فایل اکسل سازمان (اختیاری)</p>
              <p className="text-[11px] text-gray-500">هر سطر با کد پرسنلی، کد ملی، موبایل یا نام به مشتری وصل می‌شود و مبلغش در ستون «دریافت» می‌نشیند.</p>
            </div>
            <label className={`${btn.soft} cursor-pointer`}>
              <Upload className="h-4 w-4" aria-hidden /> {match ? "فایل دیگر" : "انتخاب فایل"}
              <input type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
          </div>
          {match && (
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex flex-wrap gap-2">
                <Badge tone="green">{faNum(match.rows.length - match.unmatched)} سطر وصل شد</Badge>
                {match.unmatched > 0 && <Badge tone="red">{faNum(match.unmatched)} سطر ناشناس</Badge>}
                {match.missing.length > 0 && <Badge tone="amber">{faNum(match.missing.length)} نفر در فایل نیستند</Badge>}
                <Badge>جمع فایل {formatAmount(B(match.total))}</Badge>
              </div>
              {org.commissionBp > 0 && (
                <label className="flex items-center gap-2 font-bold">
                  <input
                    type="checkbox"
                    checked={gross}
                    onChange={(e) => {
                      setGross(e.target.checked);
                      applyMatch(match, e.target.checked);
                    }}
                    className="h-4 w-4"
                  />
                  مبلغ‌های فایل «کسر از حقوق» است (ناخالص) — پورسانت {pct(org.commissionBp)} کم شود
                </label>
              )}
              {match.unmatched > 0 && (
                <div className="rounded-xl bg-red-50 p-2 text-red-700 dark:bg-red-500/10 dark:text-red-300">
                  <p className="font-black">سطرهای ناشناس (ثبت نمی‌شوند):</p>
                  {match.rows
                    .filter((r) => !r.partyId)
                    .map((r) => (
                      <p key={r.line}>
                        سطر {faNum(r.line)}: {r.text || "—"} — {formatAmount(net(B(r.amount)))}
                      </p>
                    ))}
                </div>
              )}
              {match.missing.length > 0 && (
                <p className="rounded-xl bg-amber-50 p-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                  در فایل نیستند: {match.missing.map((m) => `${m.name} (${formatAmount(B(m.toPay))})`).join("، ")}
                </p>
              )}
            </div>
          )}
        </div>

        {!list ? (
          <p className="text-xs text-gray-400">…</p>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-xs font-bold leading-6 text-gray-600 dark:text-gray-300">
                فقط کسانی را تیک بزنید که در فهرست پرداختی سازمان آمده‌اند؛ مبلغ قابل دریافت خودش می‌نشیند و عوض‌شدنی است. ردیف بی‌تیک در این دریافت نیست و دست نمی‌خورد.
              </p>
              <button
                type="button"
                onClick={() => {
                  setAmounts(Object.fromEntries(list.rows.filter((r) => B(r.toPay) > 0n).map((r) => [r.partyId, r.toPay])));
                  setMissed({});
                }}
                className={btn.small}
              >
                همه طبق فهرست ({faNum(list.rows.filter((r) => B(r.toPay) > 0n).length)} نفر)
              </button>
              {(total > 0n || Object.values(missed).some(Boolean)) && (
                <button
                  type="button"
                  onClick={() => {
                    setAmounts({});
                    setMissed({});
                  }}
                  className={btn.small}
                >
                  پاک کردن
                </button>
              )}
            </div>
            <div className="overflow-x-auto rounded-xl border border-gray-100 dark:border-white/5">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-white/5">
                <tr>
                  <th className="w-10 px-3 py-2" />
                  <th className="px-3 py-2 text-right">مشتری</th>
                  <th className="px-3 py-2 text-left">قابل دریافت</th>
                  {match && <th className="px-3 py-2 text-left">در فایل</th>}
                  <th className="px-3 py-2 text-left">دریافت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                {[
                  ...list.rows.map((r) => ({
                    partyId: r.partyId,
                    name: r.name,
                    sub: [r.parts.map((p) => `قسط ${faNum(p.seq)} از ${faNum(p.months)}${B(p.paid) >= B(p.amount) ? " (دریافت شده)" : ""}`).join(" · "), B(r.overdue) > 0n ? `معوق ${faNum(r.overdueCount)} قسط` : "", r.employeeCode ? `پرسنلی ${faNum(r.employeeCode)}` : ""].filter(Boolean).join(" · "),
                    toPay: B(r.toPay),
                  })),
                  ...extra.map((p) => ({ partyId: p.partyId, name: match?.rows.find((r) => r.partyId === p.partyId)?.name ?? "", sub: "قسط این ماه ندارد (پیش‌پرداخت)", toPay: 0n })),
                ].map((r) => {
                  const inFile = match?.perParty.find((p) => p.partyId === r.partyId);
                  const v = B(amounts[r.partyId] || "0");
                  const on = v > 0n;
                  const off = !!missed[r.partyId];
                  const short = !org.selfPay && r.toPay > 0n && ((on && v < r.toPay) || off);
                  return (
                    <tr key={r.partyId} className={on ? "bg-emerald-50/50 dark:bg-emerald-500/5" : off ? "bg-amber-50/50 dark:bg-amber-500/5" : ""}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={r.toPay <= 0n && !on}
                          onChange={(e) => {
                            setAmounts((a) => ({ ...a, [r.partyId]: e.target.checked ? r.toPay.toString() : "" }));
                            if (e.target.checked) setMissed((m) => ({ ...m, [r.partyId]: false }));
                          }}
                          className="h-4 w-4 accent-emerald-600"
                          aria-label={`${r.name} پرداخت شد`}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-bold">{r.name}</p>
                        {r.sub && <p className="text-[10px] text-gray-500">{r.sub}</p>}
                        {!org.selfPay && r.toPay > 0n && !on && (
                          <label className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                            <input type="checkbox" checked={off} onChange={(e) => setMissed((m) => ({ ...m, [r.partyId]: e.target.checked }))} className="h-3.5 w-3.5 accent-amber-600" />
                            در فهرست سازمان هست ولی کسر نشد
                          </label>
                        )}
                        {short && (
                          <select
                            value={why[r.partyId] ?? "UNKNOWN"}
                            onChange={(e) => setWhy((w) => ({ ...w, [r.partyId]: e.target.value }))}
                            className="mt-1 block rounded-lg border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                            aria-label={`دلیل کسری ${r.name}`}
                          >
                            {Object.entries(GAP_REASONS).map(([k, l]) => (
                              <option key={k} value={k}>
                                کسری {formatAmount(r.toPay - v)} — {l}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="px-3 py-2 text-left tabular-nums text-gray-500">{r.toPay > 0n ? formatAmount(r.toPay) : <span className="text-[11px] text-emerald-600">چیزی نمانده</span>}</td>
                      {match && <td className="px-3 py-2 text-left tabular-nums text-gray-500">{inFile ? formatAmount(net(B(inFile.amount))) : "—"}</td>}
                      <td className="px-3 py-1.5 text-left">
                        <input
                          value={amounts[r.partyId] ? formatAmount(B(amounts[r.partyId])) : ""}
                          onChange={(e) => {
                            setAmounts((a) => ({ ...a, [r.partyId]: parseAmountInput(e.target.value) }));
                            setMissed((m) => ({ ...m, [r.partyId]: false }));
                          }}
                          inputMode="numeric"
                          placeholder="—"
                          className={`w-36 rounded-lg border px-2 py-1.5 text-left text-sm font-bold tabular-nums outline-none focus:border-blue-400 dark:bg-white/5 ${on && v !== r.toPay ? "border-amber-300 bg-amber-50 dark:border-amber-500/30" : "border-gray-200 dark:border-white/10"}`}
                          dir="ltr"
                          aria-label={`مبلغ دریافت ${r.name}`}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-gray-50 font-black dark:bg-white/5">
                <tr>
                  <td />
                  <td className="px-3 py-2">جمع {faNum(Object.values(amounts).filter((x) => B(x || "0") > 0n).length)} نفر</td>
                  <td className="px-3 py-2 text-left tabular-nums">{formatAmount(expected)}</td>
                  {match && <td className="px-3 py-2 text-left tabular-nums">{formatAmount(net(B(match.total)))}</td>}
                  <td className="px-3 py-2 text-left tabular-nums text-emerald-600">{formatAmount(total)}</td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
        )}
        <Field label="یادداشت">
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="مثلاً واریز حقوق آذر، نامه‌ی شماره‌ی …" />
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  );
}
