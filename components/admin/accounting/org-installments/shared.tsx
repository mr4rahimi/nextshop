"use client";

/**
 * اقساط سازمانی — اجزای مشترک رابط: فرم سازمان، پنجره‌ی قرارداد، رنگ و برچسب‌ها.
 * docs/plans/org-installments.md
 */

import { Fragment, useEffect, useState } from "react";
import { ArrowLeftRight, CalendarRange, Printer, Undo2, UserRoundX, Wallet } from "lucide-react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { formatJalali, toJalali } from "@/lib/club/jalali";
import { faNum, formatAmount, parseAmountInput } from "@/lib/accounting/money";
import { api, Badge, btn, ErrorText, Field, inputCls, Sheet } from "../ui";

export const B = (v: string | bigint | number | null | undefined) => {
  try {
    return BigInt(v ?? 0);
  } catch {
    return 0n;
  }
};
export const pct = (bp: number) => `${faNum(bp / 100)}٪`;
export const COLORS = ["#2563eb", "#059669", "#d97706", "#dc2626", "#7c3aed", "#0891b2", "#db2777", "#4b5563"];
export const orgColor = (c: string | null | undefined) => c || "#4f46e5";
/** «1405-09» ← «آذر ۱۴۰۵» */
const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
export const periodFa = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  return `${MONTHS[m - 1] ?? ""} ${faNum(y)}`;
};

export interface Org {
  id: string;
  name: string;
  partyId: string;
  months: number;
  /** قسط متغیر: بازه‌ی مجاز (هر دو خالی = ثابت) */
  monthsMin?: number | null;
  monthsMax?: number | null;
  commissionBp: number;
  capPerCustomer: string | null;
  capTotal: string | null;
  minPurchase: string | null;
  firstDueMonths: number;
  dueDay: number;
  roundTo: number;
  requireRef: boolean;
  contractNo: string | null;
  contactName: string | null;
  contactPhone: string | null;
  note: string | null;
  color: string | null;
  isActive: boolean;
  /** اقساط شخصی وب حساب — خود مشتری می‌پردازد */
  selfPay?: boolean;
  letterRecipient?: string | null;
  letterSubject?: string | null;
  letterBody?: string | null;
}

/** «۶ قسط» یا «۴ تا ۱۰ قسط» */
export const monthsText = (o: { months: number; monthsMin?: number | null; monthsMax?: number | null }) =>
  o.monthsMin && o.monthsMax ? `${faNum(o.monthsMin)} تا ${faNum(o.monthsMax)} قسط` : `${faNum(o.months)} قسط`;

/** انتخاب تعداد قسط در صندوق و فاکتور (سازمان قسط متغیر) */
export function MonthsPicker({ min, max, value, onChange, color }: { min: number; max: number; value: number; onChange: (n: number) => void; color?: string | null }) {
  const opts = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  if (opts.length > 13) {
    return (
      <input
        value={faNum(value)}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\D/g, ""));
          if (n) onChange(n);
        }}
        inputMode="numeric"
        className={`${inputCls} w-24`}
        aria-label="تعداد قسط"
      />
    );
  }
  return (
    <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="تعداد قسط">
      {opts.map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          onClick={() => onChange(n)}
          className={`min-w-[2.25rem] rounded-lg border-2 px-2 py-1 text-sm font-black tabular-nums transition ${value === n ? "bg-white text-white dark:bg-white/10" : "border-gray-200 bg-white/60 text-gray-600 dark:border-white/10 dark:bg-white/[0.03] dark:text-gray-300"}`}
          style={value === n ? { borderColor: orgColor(color), background: orgColor(color) } : undefined}
        >
          {faNum(n)}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, total, color }: { value: bigint; total: bigint; color?: string }) {
  const p = total > 0n ? Number((value * 1000n) / total) / 10 : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
      <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, p)}%`, background: color ?? "#10b981" }} />
    </div>
  );
}

export function Terms({ o }: { o: Pick<Org, "months" | "monthsMin" | "monthsMax" | "commissionBp" | "capPerCustomer" | "dueDay" | "firstDueMonths"> }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Badge tone="blue">{o.monthsMin && o.monthsMax ? `${monthsText(o)} (پیش‌فرض ${faNum(o.months)})` : `${faNum(o.months)} قسط ماهانه`}</Badge>
      {o.commissionBp > 0 && <Badge tone="amber">پورسانت {pct(o.commissionBp)}</Badge>}
      {o.capPerCustomer && <Badge>سقف هر نفر {formatAmount(B(o.capPerCustomer))}</Badge>}
      <Badge>
        {o.dueDay ? `سررسید ${faNum(o.dueDay)} هر ماه` : "سررسید همان روز خرید"}
        {o.firstDueMonths !== 1 ? ` · قسط اول ${o.firstDueMonths ? `${faNum(o.firstDueMonths)} ماه بعد` : "همان ماه"}` : ""}
      </Badge>
    </div>
  );
}

// ── فرم سازمان ───────────────────────────────────────────────────────────

export function OrgForm({ org, onClose, onSaved }: { org: Org | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState({
    name: org?.name ?? "",
    months: String(org?.months ?? 6),
    variable: !!(org?.monthsMin && org?.monthsMax),
    monthsMin: String(org?.monthsMin ?? 4),
    monthsMax: String(org?.monthsMax ?? 10),
    commissionPct: String((org?.commissionBp ?? 0) / 100),
    capPerCustomer: org?.capPerCustomer ?? "",
    capTotal: org?.capTotal ?? "",
    minPurchase: org?.minPurchase ?? "",
    firstDueMonths: String(org?.firstDueMonths ?? 1),
    dueDay: String(org?.dueDay ?? 25),
    roundTo: String(org?.roundTo ?? 1000),
    requireRef: org?.requireRef ?? true,
    contractNo: org?.contractNo ?? "",
    contactName: org?.contactName ?? "",
    contactPhone: org?.contactPhone ?? "",
    note: org?.note ?? "",
    color: org?.color ?? COLORS[0],
    isActive: org?.isActive ?? true,
    letterRecipient: org?.letterRecipient ?? "",
    letterSubject: org?.letterSubject ?? "",
    letterBody: org?.letterBody ?? "",
  });
  const [letterOpen, setLetterOpen] = useState(!!(org?.letterSubject || org?.letterBody));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const money = (k: "capPerCustomer" | "capTotal" | "minPurchase") => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: parseAmountInput(e.target.value) }));
  // نمونه‌ی محاسبه برای ۱۰ میلیون
  const sample = 10_000_000n;
  const bp = BigInt(Math.round((Number(f.commissionPct.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))) || 0) * 100));
  const net = sample - (sample * bp) / 10_000n;
  const months = BigInt(Math.max(1, Number(f.months) || 1));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ org: { id: string } }>(org ? `/api/admin/accounting/installment-orgs/${org.id}` : "/api/admin/accounting/installment-orgs", {
        method: org ? "PATCH" : "POST",
        json: { ...f, monthsMin: f.variable ? f.monthsMin : null, monthsMax: f.variable ? f.monthsMax : null, variable: undefined },
      });
      onSaved(r.org.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ذخیره نشد");
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={org ? `شرایط ${org.name}` : "سازمان تازه"}
      help="accountingOrgInstallments"
      footer={
        <button onClick={save} disabled={busy} className={`${btn.primary} w-full`}>
          {busy ? "…" : "ذخیره"}
        </button>
      }
    >
      <div className="space-y-3">
        <Field label="نام سازمان یا شرکت">
          <input value={f.name} onChange={set("name")} className={inputCls} placeholder="مثلاً آموزش و پرورش ساری" autoFocus={!org} />
        </Field>
        <div className="rounded-xl border border-gray-100 p-3 dark:border-white/5">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="نوع تعداد قسط">
            {[
              { v: false, l: "تعداد قسط ثابت" },
              { v: true, l: "متغیر — صندوقدار انتخاب می‌کند" },
            ].map((x) => (
              <button
                key={String(x.v)}
                type="button"
                role="radio"
                aria-checked={f.variable === x.v}
                onClick={() => setF((y) => ({ ...y, variable: x.v }))}
                className={`rounded-lg border-2 px-3 py-1.5 text-xs font-black ${f.variable === x.v ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300" : "border-gray-200 text-gray-500 dark:border-white/10"}`}
              >
                {x.l}
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3">
            {f.variable && (
              <Field label="کمترین">
                <input value={f.monthsMin} onChange={set("monthsMin")} inputMode="numeric" className={inputCls} />
              </Field>
            )}
            {f.variable && (
              <Field label="بیشترین">
                <input value={f.monthsMax} onChange={set("monthsMax")} inputMode="numeric" className={inputCls} />
              </Field>
            )}
            <Field label={f.variable ? "پیش‌فرض صندوق" : "تعداد قسط (ماه)"}>
              <input value={f.months} onChange={set("months")} inputMode="numeric" className={inputCls} />
            </Field>
          </div>
          {f.variable && <p className="mt-2 text-[11px] text-gray-500">در صندوق و فاکتور، عددی بین کمترین و بیشترین انتخاب می‌شود. پیش‌فرض همان است که اول انتخاب‌شده می‌آید.</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="پورسانت سازمان (٪)" hint="از مبلغ خرید کم و بقیه قسط می‌شود">
            <input value={f.commissionPct} onChange={set("commissionPct")} inputMode="decimal" className={inputCls} />
          </Field>
        </div>
        <div className="rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold leading-6 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
          نمونه: خرید {formatAmount(sample)} تومان ← {bp > 0n ? `پورسانت ${formatAmount(sample - net)} ← ` : ""}
          {faNum(Number(months))} قسط حدود {formatAmount(net / months)} تومان که سازمان هر ماه می‌پردازد.
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="سقف خرید هر نفر (تومان)" hint="جمع خریدهای اقساطی باز هر کارمند؛ خالی = بی‌سقف">
            <input value={f.capPerCustomer ? formatAmount(B(f.capPerCustomer)) : ""} onChange={money("capPerCustomer")} inputMode="numeric" className={inputCls} placeholder="مثلاً ۲۰٬۰۰۰٬۰۰۰" />
          </Field>
          <Field label="سقف کل اعتبار سازمان" hint="مانده‌ی اقساط همه؛ خالی = بی‌سقف">
            <input value={f.capTotal ? formatAmount(B(f.capTotal)) : ""} onChange={money("capTotal")} inputMode="numeric" className={inputCls} />
          </Field>
          <Field label="حداقل خرید اقساطی">
            <input value={f.minPurchase ? formatAmount(B(f.minPurchase)) : ""} onChange={money("minPurchase")} inputMode="numeric" className={inputCls} />
          </Field>
          <Field label="گرد کردن قسط (تومان)" hint="اختلاف در قسط آخر">
            <select value={f.roundTo} onChange={set("roundTo")} className={inputCls}>
              {[0, 100, 1000, 10000].map((r) => (
                <option key={r} value={r}>
                  {r ? formatAmount(r) : "گرد نشود"}
                </option>
              ))}
            </select>
          </Field>
          <Field label="روز سررسید هر ماه" hint="۰ = همان روزِ خرید (مثل وب حساب)">
            <input value={f.dueDay} onChange={set("dueDay")} inputMode="numeric" className={inputCls} />
          </Field>
          <Field label="قسط اول چند ماه بعد؟">
            <select value={f.firstDueMonths} onChange={set("firstDueMonths")} className={inputCls}>
              {[0, 1, 2, 3].map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? "همان ماه خرید" : m === 1 ? "ماه بعد" : `${faNum(m)} ماه بعد`}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm font-bold">
          <input type="checkbox" checked={f.requireRef} onChange={(e) => setF((x) => ({ ...x, requireRef: e.target.checked }))} className="h-4 w-4" />
          کد پرسنلی یا شماره‌ی معرفی‌نامه هنگام فروش لازم است
        </label>
        <p className="pt-2 text-xs font-black text-gray-500">قرارداد و تماس</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="شماره‌ی قرارداد">
            <input value={f.contractNo} onChange={set("contractNo")} className={inputCls} />
          </Field>
          <Field label="مسئول طرف سازمان">
            <input value={f.contactName} onChange={set("contactName")} className={inputCls} />
          </Field>
          <Field label="تلفن">
            <input value={f.contactPhone} onChange={set("contactPhone")} inputMode="tel" dir="ltr" className={inputCls} />
          </Field>
          <Field label="رنگ">
            <div className="flex gap-1.5 pt-1.5">
              {COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setF((x) => ({ ...x, color: c }))} className={`h-7 w-7 rounded-full ring-offset-2 dark:ring-offset-gray-900 ${f.color === c ? "ring-2 ring-gray-900 dark:ring-white" : ""}`} style={{ background: c }} aria-label={c} />
              ))}
            </div>
          </Field>
        </div>
        <Field label="یادداشت">
          <textarea value={f.note} onChange={set("note")} rows={2} className={inputCls} placeholder="مثلاً فهرست هر ماه تا ۲۰ام ایمیل می‌شود" />
        </Field>
        <p className="pt-2 text-xs font-black text-gray-500">نامه‌ی ماهانه</p>
        <Field label="گیرنده‌ی نامه" hint="خالی = «ریاست محترم …»">
          <input value={f.letterRecipient} onChange={set("letterRecipient")} className={inputCls} placeholder={`مثلاً مدیر محترم امور مالی ${f.name || "سازمان"}`} />
        </Field>
        {!letterOpen ? (
          <button type="button" onClick={() => setLetterOpen(true)} className="text-xs font-bold text-blue-600">
            + متن ویژه برای این سازمان (وگرنه متن پیش‌فرض تنظیمات نامه)
          </button>
        ) : (
          <>
            <Field label="موضوع ویژه" hint="خالی = موضوع پیش‌فرض">
              <input value={f.letterSubject} onChange={set("letterSubject")} className={inputCls} />
            </Field>
            <Field label="متن ویژه" hint="جای‌نگهدارها مثل {ماه} و {جمع_کسر} کار می‌کنند؛ خالی = متن پیش‌فرض">
              <textarea value={f.letterBody} onChange={set("letterBody")} rows={5} className={inputCls} />
            </Field>
          </>
        )}
        {org && (
          <label className="flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" checked={f.isActive} onChange={(e) => setF((x) => ({ ...x, isActive: e.target.checked }))} className="h-4 w-4" /> فعال (در صندوق دیده می‌شود)
          </label>
        )}
        {org && <p className="text-[11px] text-gray-400">تغییر شرایط فقط روی خریدهای بعدی اثر دارد.</p>}
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  );
}

// ── پنجره‌ی قرارداد ───────────────────────────────────────────────────────

interface ContractD {
  id: string;
  number: number;
  partyId: string;
  customerName: string;
  mobile: string | null;
  nationalId: string | null;
  employeeCode: string | null;
  letterNo: string | null;
  total: string;
  commission: string;
  commissionBp: number;
  net: string;
  months: number;
  status: "ACTIVE" | "DONE" | "VOID";
  voidReason: string | null;
  createdAt: string;
  createdByName: string;
  planPending?: boolean;
  editLog?: string | null;
  org: { id: string; name: string; color: string | null; selfPay: boolean; roundTo?: number };
  invoice: { id: string; number: number | null } | null;
  adjustments: { id: string; number: number; kind: "RETURN" | "TRANSFER"; gross: string; net: string; reason: string; createdByName: string; createdAt: string; voidedAt: string | null; voidReason: string | null; posTicketId: string | null; newContractId: string | null; target?: { id: string; number: number; org: { name: string; selfPay: boolean } } | null }[];
  ticket: { id: string; number: number } | null;
  movedFrom?: { id: string; number: number; org: { name: string } } | null;
  legacyRef: string | null;
  note: string | null;
  items: { id: string; seq: number; dueDate: string; amount: string; origAmount: string | null; paid: string; legacyPaid: string; legacyPaidAt: string | null; lines: { amount: string; settlement: { number: number; period: string; createdAt: string; voidedAt: string | null } }[] }[];
}
export interface OrgLite {
  id: string;
  name: string;
  color: string | null;
  selfPay: boolean;
  isActive: boolean;
  commissionBp: number;
  months?: number;
  monthsMin?: number | null;
  monthsMax?: number | null;
}
type Treasury = { id: string; name: string; kind: string };

export const STATUS_LABEL = { ACTIVE: "در جریان", DONE: "تسویه", VOID: "باطل" } as const;
export const ADJ_LABEL = { RETURN: "مرجوعی", TRANSFER: "انتقال مانده" } as const;
const grossOf = (net: bigint, bp: number) => (bp > 0 ? (net * 10_000n + BigInt(10_000 - bp) / 2n) / BigInt(10_000 - bp) : net);
/** «1405-09» از تاریخ میلادی */
export const periodOfDate = (d: Date) => {
  const j = toJalali(d);
  return `${j.year}-${String(j.month).padStart(2, "0")}`;
};
/** «YYYY-MM-DD» برای JalaliDatePicker */
export const dayValue = (d: Date) => d.toISOString().slice(0, 10);
const adjTitle = (a: ContractD["adjustments"][number]) =>
  a.kind === "RETURN" ? "مرجوعی" : a.target ? (a.target.org.selfPay ? "انتقال به اقساط شخصی" : `انتقال به «${a.target.org.name}»`) : "انتقال مانده به مشتری";

export function ContractSheet({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const [d, setD] = useState<ContractD | null>(null);
  const [can, setCan] = useState<{ sell: boolean; settle: boolean; manage?: boolean } | null>(null);
  const [treasuries, setTreasuries] = useState<Treasury[]>([]);
  const [orgs, setOrgs] = useState<OrgLite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adjust, setAdjust] = useState<"RETURN" | "TRANSFER" | "MOVE" | null>(null);
  const [replan, setReplan] = useState(false);
  const [receive, setReceive] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    api<{ contract: ContractD; can: { sell: boolean; settle: boolean; manage: boolean }; treasuries: Treasury[]; orgs: OrgLite[] }>(`/api/admin/accounting/installment-orgs/contracts/${id}`)
      .then((r) => {
        setD(r.contract);
        setCan(r.can);
        setTreasuries(r.treasuries ?? []);
        setOrgs(r.orgs ?? []);
      })
      .catch((e) => setError(e.message));
  }, [id, tick]);
  const changed = () => {
    setTick((t) => t + 1);
    onChanged?.();
  };
  async function voidAdj(a: ContractD["adjustments"][number]) {
    const reason = window.prompt(`${adjTitle(a)} ${faNum(a.number)} (${formatAmount(B(a.gross))} تومان) باطل شود؟ قسط‌ها به مبلغ قبل برمی‌گردند. دلیل؟`);
    if (!reason) return;
    setBusy(true);
    try {
      await api(`/api/admin/accounting/installment-orgs/adjustments/${a.id}`, { method: "POST", json: { reason } });
      changed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    }
    setBusy(false);
  }
  async function confirmPlan() {
    setBusy(true);
    try {
      await api(`/api/admin/accounting/installment-orgs/contracts/${id}/plan`, { method: "POST", json: { action: "confirm" } });
      changed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    }
    setBusy(false);
  }
  async function voidIt() {
    const reason = window.prompt(
      d?.legacyRef
        ? "ابطال قرارداد وب حساب: مانده‌ی اقساط باز از حساب سازمان به حساب خود مشتری برمی‌گردد. دلیل؟"
        : "ابطال قرارداد: دریافت اقساطی باطل و فاکتور مشتری دوباره باز (بدهکار) می‌شود. دلیل؟",
    );
    if (!reason) return;
    setBusy(true);
    try {
      await api(`/api/admin/accounting/installment-orgs/contracts/${id}`, { method: "POST", json: { reason } });
      onChanged?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
      setBusy(false);
    }
  }
  const paid = d ? d.items.reduce((s, i) => s + B(i.paid), 0n) : 0n;
  const openNet = d ? d.items.reduce((s, i) => s + (B(i.amount) > B(i.paid) ? B(i.amount) - B(i.paid) : 0n), 0n) : 0n;
  const openGross = d ? (d.org.selfPay ? openNet : grossOf(openNet, d.commissionBp)) : 0n;
  const editor = !!can && (can.sell || can.settle || !!can.manage);
  const liveAdj = d ? d.adjustments.some((a) => !a.voidedAt) : false;
  const canAdjust = !!d && d.status === "ACTIVE" && openNet > 0n && !!can && (can.sell || can.settle);
  // دریافت ثبت‌شده در خود پنل (نه وب حساب) — ابطال را می‌بندد
  const panelPaid = d ? d.items.reduce((s, i) => s + B(i.paid) - B(i.legacyPaid), 0n) : 0n;
  const paidCount = d ? d.items.filter((i) => B(i.amount) > 0n && B(i.paid) >= B(i.amount)).length : 0;
  const leftCount = d ? d.items.filter((i) => B(i.amount) > B(i.paid)).length : 0;
  const last = d?.items[d.items.length - 1];
  const today = new Date();
  return (
    <Sheet open onClose={onClose} title={d ? `قرارداد اقساط ${faNum(d.number)} — ${d.customerName}` : "قرارداد"} help="accountingOrgPeople" wide>
      {!d ? (
        error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">…</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={d.status === "DONE" ? "green" : d.status === "VOID" ? "red" : "blue"}>{STATUS_LABEL[d.status]}</Badge>
            {d.planPending && d.status === "ACTIVE" && <Badge tone="amber">منتظر قسط‌بندی</Badge>}
            <a href={`/admin/accounting/installment-orgs/${d.org.id}`} className="text-xs font-bold hover:underline" style={{ color: orgColor(d.org.color) }}>
              {d.org.name}
            </a>
            <a href={`/admin/accounting/parties/${d.partyId}`} className="text-xs font-bold text-blue-600 hover:underline">
              صورت‌حساب {d.customerName}
            </a>
            <span className="text-xs text-gray-400">
              {formatJalali(new Date(d.createdAt))} · {d.createdByName}
            </span>
            {d.ticket && (
              <a href={`/admin/accounting/pos/tickets/${d.ticket.id}/print`} target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-600">
                رسید صندوق {faNum(d.ticket.number)}
              </a>
            )}
            {d.invoice && (
              <a href={`/admin/accounting/invoices/${d.invoice.id}`} className="text-xs font-bold text-blue-600">
                فاکتور فروش {faNum(d.invoice.number ?? 0)}
              </a>
            )}
            {d.legacyRef && <Badge tone="amber">منتقل‌شده از وب حساب (کد {faNum(Number(d.legacyRef.split(":")[1] ?? 0))})</Badge>}
            {d.movedFrom && <Badge tone="blue">از قرارداد {faNum(d.movedFrom.number)} «{d.movedFrom.org.name}»</Badge>}
          </div>
          {d.planPending && d.status === "ACTIVE" && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold leading-6 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              <span className="min-w-0 flex-1">تعداد قسط این خرید هنوز قطعی نیست (جدول فعلی پیش‌فرض {faNum(d.months)} قسطی است). وقتی فهرست سازمان رسید، «قسط‌بندی» را بزنید یا همین جدول را تأیید کنید.</span>
              {editor && (
                <>
                  <button onClick={() => setReplan(true)} className={`${btn.small} !bg-amber-600 !text-white`}>
                    قسط‌بندی
                  </button>
                  <button onClick={confirmPlan} disabled={busy} className={btn.small}>
                    همین درست است
                  </button>
                </>
              )}
            </div>
          )}
          {d.note && <p className="text-xs leading-6 text-gray-500">{d.note}</p>}
          {d.voidReason && <p className="text-xs text-red-600">دلیل ابطال: {d.voidReason}</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Mini label="مبلغ خرید" value={formatAmount(B(d.total))} />
            <Mini label={d.org.selfPay ? "مبلغ قسطی" : `مبلغ قسطی (پورسانت ${pct(d.commissionBp)})`} value={formatAmount(B(d.net))} />
            <Mini label="دریافت‌شده" value={formatAmount(paid)} tone="green" />
            <Mini label="مانده" value={formatAmount(openNet)} tone={openNet > 0n ? "amber" : "green"} />
          </div>
          <p className="rounded-xl bg-gray-50 px-3 py-2 text-xs font-bold leading-6 text-gray-700 dark:bg-white/[0.03] dark:text-gray-200">
            {faNum(d.items.length)} قسط · {faNum(paidCount)} قسط دریافت شده · {leftCount ? `${faNum(leftCount)} قسط مانده` : "همه دریافت شده"}
            {last && ` · آخرین سررسید ${formatJalali(new Date(last.dueDate))}`}
          </p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-xl bg-gray-50 p-3 text-xs dark:bg-white/[0.03] sm:grid-cols-4">
            <span>موبایل: <b dir="ltr">{d.mobile ? faNum(d.mobile) : "—"}</b></span>
            <span>کد ملی: <b>{d.nationalId ? faNum(d.nationalId) : "—"}</b></span>
            <span>کد پرسنلی: <b>{d.employeeCode ? faNum(d.employeeCode) : "—"}</b></span>
            <span>معرفی‌نامه: <b>{d.letterNo ?? "—"}</b></span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-gray-100 dark:border-white/5">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-right">قسط</th>
                  <th className="px-3 py-2 text-right">سررسید</th>
                  <th className="px-3 py-2 text-left">مبلغ</th>
                  <th className="px-3 py-2 text-left">دریافت</th>
                  <th className="px-3 py-2 text-right">از کجا</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                {d.items.map((i) => {
                  const done = B(i.paid) >= B(i.amount);
                  const late = !done && new Date(i.dueDate) < today;
                  const left = B(i.amount) - B(i.paid);
                  return (
                    <Fragment key={i.id}>
                      <tr className={done ? "text-gray-400" : ""}>
                        <td className="px-3 py-2 font-bold">
                          {faNum(i.seq)}
                          <span className="text-[10px] font-normal text-gray-400"> از {faNum(d.items.length)}</span>
                        </td>
                        <td className={`px-3 py-2 ${late ? "font-bold text-red-600" : ""}`}>{formatJalali(new Date(i.dueDate))}</td>
                        <td className="px-3 py-2 text-left tabular-nums">
                          {i.origAmount && B(i.origAmount) !== B(i.amount) && <span className="ml-1.5 text-[11px] text-gray-400 line-through">{formatAmount(B(i.origAmount))}</span>}
                          {formatAmount(B(i.amount))}
                        </td>
                        <td className={`px-3 py-2 text-left tabular-nums ${done ? "text-emerald-600" : ""}`}>{B(i.paid) > 0n ? formatAmount(B(i.paid)) : "—"}</td>
                        <td className="px-3 py-2 text-[11px] text-gray-500">
                          {[
                            B(i.legacyPaid) > 0n ? `وب حساب${i.legacyPaidAt ? ` ${formatJalali(new Date(i.legacyPaidAt))}` : ""}` : null,
                            ...i.lines.filter((l) => !l.settlement.voidedAt).map((l) => `دریافت ${faNum(l.settlement.number)} (${formatJalali(new Date(l.settlement.createdAt))})`),
                          ]
                            .filter(Boolean)
                            .join("، ") || "—"}
                        </td>
                        <td className="px-2 py-1.5 text-left">
                          {!done && d.status === "ACTIVE" && can?.settle && treasuries.length > 0 && receive !== i.id && (
                            <button onClick={() => setReceive(i.id)} className={`${btn.small} !bg-emerald-50 !text-emerald-700 dark:!bg-emerald-500/10`}>
                              <Wallet className="h-3.5 w-3.5" aria-hidden /> ثبت دریافت
                            </button>
                          )}
                        </td>
                      </tr>
                      {receive === i.id && (
                        <tr>
                          <td colSpan={6} className="bg-emerald-50/60 px-3 py-3 dark:bg-emerald-500/5">
                            <QuickReceipt
                              contract={d}
                              item={i}
                              left={left}
                              treasuries={treasuries}
                              onCancel={() => setReceive(null)}
                              onDone={() => {
                                setReceive(null);
                                changed();
                              }}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {d.adjustments.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-black text-gray-500">مرجوعی و انتقال مانده</p>
              {d.adjustments.map((a) => (
                <div key={a.id} className={`flex flex-wrap items-center gap-2 rounded-xl border border-gray-100 px-3 py-2 text-xs dark:border-white/5 ${a.voidedAt ? "opacity-50" : ""}`}>
                  <Badge tone={a.kind === "RETURN" ? "amber" : "blue"}>{adjTitle(a)}</Badge>
                  <span className="font-black tabular-nums">{formatAmount(B(a.gross))}</span>
                  <span className="text-gray-500">
                    {formatJalali(new Date(a.createdAt))} · {a.createdByName} · {a.reason}
                    {a.target && ` · قرارداد تازه ${faNum(a.target.number)}`}
                  </span>
                  {a.voidedAt && <span className="font-bold text-red-600">باطل: {a.voidReason}</span>}
                  {!a.voidedAt && !a.posTicketId && can && (can.sell || can.settle) && (
                    <button onClick={() => voidAdj(a)} disabled={busy} className="mr-auto font-bold text-red-600">
                      ابطال
                    </button>
                  )}
                  {!a.voidedAt && a.posTicketId && <span className="mr-auto text-[11px] text-gray-400">از صندوق — با ابطال رسید مرجوعی برمی‌گردد</span>}
                </div>
              ))}
            </div>
          )}
          {d.editLog && (
            <details className="rounded-xl bg-gray-50 px-3 py-2 text-[11px] text-gray-500 dark:bg-white/[0.03]">
              <summary className="cursor-pointer font-bold">سابقه‌ی ویرایش جدول</summary>
              <div className="mt-1 space-y-0.5 leading-6">
                {d.editLog.split("\n").map((l, k) => (
                  <p key={k}>{l}</p>
                ))}
              </div>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <a href={`/admin/accounting/installment-orgs/contracts/${d.id}/print?auto=1`} target="_blank" rel="noreferrer" className={btn.soft}>
              <Printer className="h-4 w-4" aria-hidden /> چاپ قرارداد
            </a>
            {d.status === "ACTIVE" && editor && !liveAdj && (
              <button onClick={() => setReplan(true)} className={btn.soft}>
                <CalendarRange className="h-4 w-4" aria-hidden /> قسط‌بندی دوباره
              </button>
            )}
            {canAdjust && (
              <button onClick={() => setAdjust("MOVE")} className={btn.soft}>
                <ArrowLeftRight className="h-4 w-4" aria-hidden /> {d.org.selfPay ? "وصل به سازمان" : "انتقال به سازمان دیگر"}
              </button>
            )}
            {canAdjust && (
              <button onClick={() => setAdjust("RETURN")} className={btn.soft}>
                <Undo2 className="h-4 w-4" aria-hidden /> مرجوعی (کم کردن قسط‌ها)
              </button>
            )}
            {canAdjust && !d.org.selfPay && (
              <button onClick={() => setAdjust("TRANSFER")} className={btn.soft}>
                <UserRoundX className="h-4 w-4" aria-hidden /> انتقال مانده به خود مشتری
              </button>
            )}
            {d.status === "ACTIVE" && !d.ticket && (d.legacyRef ? panelPaid === 0n : paid === 0n) && (
              <button onClick={voidIt} disabled={busy} className={`${btn.danger} mr-auto`}>
                ابطال قرارداد
              </button>
            )}
            {d.status === "ACTIVE" && d.ticket && paid === 0n && <p className="mr-auto self-center text-[11px] text-gray-400">برای ابطال، رسید صندوقش را باطل کنید.</p>}
          </div>
          <ErrorText>{error}</ErrorText>
          {replan && (
            <ReplanSheet
              contract={d}
              onClose={() => setReplan(false)}
              onDone={() => {
                setReplan(false);
                changed();
              }}
            />
          )}
          {adjust && (
            <AdjustSheet
              contract={d}
              kind={adjust}
              openGross={openGross}
              openNet={openNet}
              orgs={orgs}
              onClose={() => setAdjust(null)}
              onDone={() => {
                setAdjust(null);
                changed();
              }}
            />
          )}
        </div>
      )}
    </Sheet>
  );
}

/** ثبت دریافت یک قسط همان‌جا — مثل پنجره‌ی قسط وب حساب: مبلغ، تاریخ، بانک/صندوق */
function QuickReceipt({ contract: d, item, left, treasuries, onCancel, onDone }: { contract: ContractD; item: ContractD["items"][number]; left: bigint; treasuries: Treasury[]; onCancel: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(left.toString());
  const [date, setDate] = useState("");
  const [treasuryId, setTreasuryId] = useState(treasuries.find((t) => t.kind === "BANK")?.id ?? treasuries[0]?.id ?? "");
  const [tracking, setTracking] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amt = B(amount);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/accounting/installment-orgs/${d.org.id}/settlements`, {
        method: "POST",
        json: {
          period: periodOfDate(new Date(item.dueDate)),
          treasuryId,
          date: date || null,
          trackingCode: tracking || null,
          note: `قسط ${item.seq} قرارداد ${d.number} — ${d.customerName}`,
          rows: [{ partyId: d.partyId, amount: amount, installmentId: item.id }],
        },
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ثبت نشد");
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <p className="text-xs font-black text-emerald-800 dark:text-emerald-200">
        دریافت قسط {faNum(item.seq)} ({formatJalali(new Date(item.dueDate))}) — {d.org.selfPay ? `از ${d.customerName}` : `از ${d.org.name}`}
      </p>
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label="مبلغ (تومان)">
          <input value={amount ? formatAmount(B(amount)) : ""} onChange={(e) => setAmount(parseAmountInput(e.target.value))} inputMode="numeric" className={inputCls} autoFocus />
        </Field>
        <Field label="تاریخ واریز">
          <JalaliDatePicker value={date} onChange={setDate} placeholder="امروز" />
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
        <Field label="شماره‌ی پیگیری">
          <input value={tracking} onChange={(e) => setTracking(e.target.value)} className={inputCls} dir="ltr" />
        </Field>
      </div>
      {amt > left && <p className="text-[11px] font-bold text-blue-700">{formatAmount(amt - left)} بیشتر از این قسط است و روی قسط‌های بعدی می‌نشیند.</p>}
      <div className="flex gap-2">
        <button onClick={save} disabled={busy || amt <= 0n || !treasuryId} className={btn.primary}>
          {busy ? "…" : `ثبت دریافت ${formatAmount(amt)} تومان`}
        </button>
        <button onClick={onCancel} className={btn.soft}>
          انصراف
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

interface ReplanPreview {
  pool: string;
  keep: number;
  rows: { dueDate: string; amount: string }[];
  before: number;
  after: number;
  last: string;
}

/** قسط‌بندی دوباره: مانده‌ی باز در N قسط از سررسید دلخواه — پیش‌نمایش زنده */
export function ReplanSheet({ contract: d, onClose, onDone }: { contract: Pick<ContractD, "id" | "number" | "customerName" | "items" | "months" | "planPending">; onClose: () => void; onDone: () => void }) {
  const openLeft = d.items.filter((i) => B(i.amount) > B(i.paid)).length;
  const firstOpen = d.items.find((i) => B(i.amount) > B(i.paid));
  const [months, setMonths] = useState(openLeft || 1);
  const [firstDue, setFirstDue] = useState(firstOpen ? dayValue(new Date(firstOpen.dueDate)) : "");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<ReplanPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const h = setTimeout(() => {
      api<{ preview: ReplanPreview }>(`/api/admin/accounting/installment-orgs/contracts/${d.id}/plan`, { method: "POST", json: { action: "preview", months, firstDue: firstDue || null } })
        .then((r) => {
          if (!live) return;
          setPreview(r.preview);
          setError(null);
        })
        .catch((e) => live && setError(e.message));
    }, 200);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [d.id, months, firstDue]);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/accounting/installment-orgs/contracts/${d.id}/plan`, { method: "POST", json: { action: "replan", months, firstDue: firstDue || null, reason: reason || null } });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title={`قسط‌بندی — قرارداد ${faNum(d.number)} ${d.customerName}`}
      help="accountingOrgPeople"
      footer={
        <button onClick={save} disabled={busy || !preview} className={`${btn.primary} w-full`}>
          {busy ? "…" : preview ? `ثبت ${faNum(months)} قسط ${formatAmount(B(preview.rows[0]?.amount))} تومانی` : "…"}
        </button>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold leading-6 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
          مانده‌ی دریافت‌نشده‌ی این خرید به تعداد قسطی که با سازمان یا مشتری قرار گذاشته‌اید تقسیم می‌شود. قسط‌های دریافت‌شده دست نمی‌خورند و سندی عوض نمی‌شود؛ فقط جدول سررسیدها تازه می‌شود.
        </p>
        <Field label="تعداد قسط">
          <MonthsPicker min={1} max={12} value={months} onChange={setMonths} />
        </Field>
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <span>بیشتر از ۱۲؟</span>
          <input
            value={months > 12 ? faNum(months) : ""}
            onChange={(e) => {
              const n = Number(e.target.value.replace(/[۰-۹]/g, (x) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(x))).replace(/\D/g, ""));
              if (n) setMonths(Math.min(60, n));
            }}
            inputMode="numeric"
            className={`${inputCls} !w-24`}
            placeholder="مثلاً ۲۰"
            aria-label="تعداد قسط بیشتر از ۱۲"
          />
        </div>
        <Field label="سررسید قسط اول" hint="هر قسط بعدی یک ماه بعد">
          <JalaliDatePicker value={firstDue} onChange={setFirstDue} clearable={false} />
        </Field>
        <Field label="توضیح (اختیاری)">
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="مثلاً طبق فهرست آذر سازمان" />
        </Field>
        {preview && (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2">
              <Mini label="مانده‌ی قسط‌شونده" value={formatAmount(B(preview.pool))} />
              <Mini label="قسط‌های دریافت‌شده" value={`${faNum(preview.keep)} قسط`} />
              <Mini label="آخرین سررسید" value={formatJalali(new Date(preview.last))} />
            </div>
            <div className="max-h-56 overflow-y-auto rounded-xl border border-gray-100 dark:border-white/5">
              <table className="w-full text-xs">
                <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                  {preview.rows.map((r, k) => (
                    <tr key={k}>
                      <td className="px-3 py-1.5 font-bold">قسط {faNum(preview.keep + k + 1)}</td>
                      <td className="px-3 py-1.5">{formatJalali(new Date(r.dueDate))}</td>
                      <td className="px-3 py-1.5 text-left font-bold tabular-nums">{formatAmount(B(r.amount))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  );
}

function AdjustSheet({ contract: d, kind, openGross, openNet, orgs, onClose, onDone }: { contract: ContractD; kind: "RETURN" | "TRANSFER" | "MOVE"; openGross: bigint; openNet: bigint; orgs: OrgLite[]; onClose: () => void; onDone: () => void }) {
  if (kind === "MOVE") return <MoveSheet contract={d} openGross={openGross} orgs={orgs} onClose={onClose} onDone={onDone} />;
  return <ReduceSheet contract={d} kind={kind} openGross={openGross} openNet={openNet} onClose={onClose} onDone={onDone} />;
}

/** انتقال مانده به سازمان دیگر، یا وصل کردن اقساط شخصی به سازمان (بخش ۹.۴) */
function MoveSheet({ contract: d, openGross, orgs, onClose, onDone }: { contract: ContractD; openGross: bigint; orgs: OrgLite[]; onClose: () => void; onDone: () => void }) {
  const choices = orgs.filter((o) => o.id !== d.org.id && !(o.selfPay && d.org.selfPay) && (o.isActive || o.selfPay));
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = choices.find((o) => o.id === target);
  const fee = t && !t.selfPay ? (openGross * BigInt(t.commissionBp) + 5_000n) / 10_000n : 0n;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/accounting/installment-orgs/contracts/${d.id}/adjust`, { method: "POST", json: { kind: "TRANSFER", targetOrgId: target, reason, personalSchedule: true } });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title={d.org.selfPay ? `وصل کردن اقساط ${d.customerName} به سازمان` : `انتقال اقساط ${d.customerName} به سازمان دیگر`}
      help="accountingOrgPeople"
      footer={
        <button onClick={save} disabled={busy || !target || !reason.trim()} className={`${btn.primary} w-full`}>
          {busy ? "…" : t ? `انتقال ${formatAmount(openGross)} تومان به «${t.name}»` : "سازمان مقصد را انتخاب کنید"}
        </button>
      }
    >
      <div className="space-y-3 text-sm leading-7">
        <p className="rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold leading-6 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
          قسط‌های دریافت‌نشده‌ی این خرید با همان سررسیدها به سازمان انتخابی می‌روند و از این به بعد در فهرست و نامه‌ی ماهانه‌ی همان سازمان می‌آیند. قسط‌های دریافت‌شده همین‌جا می‌مانند. سند حسابداری خودکار است و با «ابطال» در همین پنجره برمی‌گردد.
        </p>
        <Mini label="مانده‌ای که منتقل می‌شود" value={formatAmount(openGross)} />
        <Field label="سازمان مقصد">
          <select value={target} onChange={(e) => setTarget(e.target.value)} className={inputCls} autoFocus>
            <option value="">انتخاب کنید…</option>
            {choices.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.commissionBp ? ` — پورسانت ${pct(o.commissionBp)}` : ""}
                {o.selfPay ? " (خود مشتری می‌پردازد)" : ""}
              </option>
            ))}
          </select>
        </Field>
        {fee > 0n && <p className="text-xs font-bold text-amber-700">پورسانت {pct(t!.commissionBp)} «{t!.name}» ({formatAmount(fee)} تومان) از این مانده کم می‌شود؛ سازمان {formatAmount(openGross - fee)} تومان قسط می‌پردازد.</p>}
        <Field label="دلیل">
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="مثلاً در وب حساب بی‌نام سازمان ثبت شده بود" />
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  );
}

function ReduceSheet({ contract: d, kind, openGross, openNet, onClose, onDone }: { contract: ContractD; kind: "RETURN" | "TRANSFER"; openGross: bigint; openNet: bigint; onClose: () => void; onDone: () => void }) {
  const [gross, setGross] = useState(kind === "RETURN" ? "" : openGross.toString());
  const [reason, setReason] = useState(kind === "TRANSFER" ? "ترک کار" : "");
  const [schedule, setSchedule] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const g = B(gross);
  const take = g > openGross ? openGross : g;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/accounting/installment-orgs/contracts/${d.id}/adjust`, { method: "POST", json: { kind, gross: kind === "RETURN" ? take.toString() : undefined, reason, personalSchedule: schedule } });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title={kind === "RETURN" ? `مرجوعی — قرارداد ${faNum(d.number)}` : `انتقال مانده به ${d.customerName}`}
      help="accountingOrgInstallments"
      footer={
        <button onClick={save} disabled={busy || !reason.trim() || (kind === "RETURN" && take <= 0n)} className={`${btn.primary} w-full`}>
          {busy ? "…" : kind === "RETURN" ? `کم کردن ${formatAmount(take)} تومان از قسط‌ها` : `انتقال ${formatAmount(openGross)} تومان به حساب مشتری`}
        </button>
      }
    >
      <div className="space-y-3 text-sm leading-7">
        <div className="grid grid-cols-2 gap-2">
          <Mini label="مانده‌ی باز (طلب از مشتری)" value={formatAmount(openGross)} />
          <Mini label={`سهم ${d.org.name}`} value={formatAmount(openNet)} />
        </div>
        {kind === "RETURN" ? (
          <>
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold leading-6 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              برای کالایی که از <b>صفحه‌ی فاکتور</b> برگشت خورده (برگشت از فروش). مبلغ برگشت از آخرین قسط به عقب کم می‌شود و سازمان کمتر کسر می‌کند؛ حساب مشتری که با فاکتور برگشت بستانکار شده بود صاف می‌شود. مرجوعی <b>از صندوق</b> این کار را خودش می‌کند.
            </p>
            <Field label="مبلغ برگشت (تومان)" hint={`حداکثر ${formatAmount(openGross)}`}>
              <input value={gross ? formatAmount(B(gross)) : ""} onChange={(e) => setGross(parseAmountInput(e.target.value))} inputMode="numeric" className={inputCls} autoFocus />
            </Field>
            {g > openGross && <p className="text-xs font-bold text-amber-700">بیشتر از مانده است؛ فقط {formatAmount(openGross)} کم می‌شود و بقیه روی حساب مشتری می‌ماند (پس دادن پول از «پرداخت»).</p>}
          </>
        ) : (
          <>
            <p className="rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold leading-6 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
              برای کارمندی که از سازمان رفته، بازنشسته شده یا سازمان دیگر کسر نمی‌کند: همه‌ی مانده از طلب سازمان برداشته و به حساب خود مشتری می‌رود؛ پورسانت این سهم برمی‌گردد. قسط‌های این قرارداد بسته می‌شوند.
            </p>
            <label className="flex items-start gap-2 text-sm font-bold">
              <input type="checkbox" checked={schedule} onChange={(e) => setSchedule(e.target.checked)} className="mt-1 h-4 w-4" />
              <span>
                جدول «اقساط شخصی» با همان سررسیدها بساز
                <span className="block text-[11px] font-normal text-gray-500">مشتری قسط‌ها را خودش می‌پردازد و در «اقساط شخصی» دیده می‌شود. خاموش = فقط بدهی در حساب مشتری.</span>
              </span>
            </label>
          </>
        )}
        <Field label="دلیل">
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder={kind === "RETURN" ? "مثلاً برگشت یک پیراهن، فاکتور برگشت ۱۲" : "مثلاً بازنشستگی، انتقال به شهر دیگر"} />
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  );
}

export function Mini({ label, value, tone }: { label: string; value: string; tone?: "green" | "red" | "amber" }) {
  const c = tone === "green" ? "text-emerald-600" : tone === "red" ? "text-rose-600" : tone === "amber" ? "text-amber-600" : "text-gray-900 dark:text-white";
  return (
    <div className="rounded-xl border border-gray-100 p-2.5 dark:border-white/5">
      <p className="text-[11px] font-bold text-gray-500">{label}</p>
      <p className={`text-base font-black tabular-nums ${c}`}>{value}</p>
    </div>
  );
}
