"use client";

/**
 * فرم بازبینی فاز ۳ ثبت هوشمند — docs/plans/smart-entry.md «فاز ۳».
 * قبض و هزینه (هر ردیف ← سرفصل هزینه، پرداخت‌شده یا نسیه) و صورت‌حساب بانک (ردیف‌ها ← تطبیق بانکی).
 * کنترل‌ها را والد (`SmartReviewClient`) حساب می‌کند و اینجا فقط نشان داده می‌شود.
 */

import Link from "next/link";
import { Plus, Trash2, Wand2 } from "lucide-react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { big, type Flag } from "@/lib/accounting/smart/draft";
import {
  balanceBreaks, EXPENSE_METHOD_KINDS, EXPENSE_METHOD_LABELS, EXPENSE_METHODS, expenseTotal, statementRows,
  type ExpenseCheckContext, type ExpenseDraft, type ExpenseLine, type ExpenseMethod, type StatementCheckContext, type StatementDraft, type StatementRow,
} from "@/lib/accounting/smart/draft-docs";
import AccountPicker, { type AccountOption } from "../AccountPicker";
import AmountInput from "../AmountInput";
import PartyPicker, { type PartyOption } from "../PartyPicker";
import { Badge, btn, Card, inputCls, Money } from "../ui";
import { LEVEL_CLS, rowLevel, TreasurySelect } from "./SmartMoneyForms";

const conv = (s: string | null, toRial: boolean) => (s === null ? null : toRial ? ((big(s) * 2n + 10n) / 20n).toString() : (big(s) * 10n).toString());

// ── قبض و هزینه ──────────────────────────────────────────────────────────

const SUGGEST_LABEL: Record<NonNullable<ExpenseLine["suggested"]>, { label: string; tone: "green" | "amber" | "blue" }> = {
  history: { label: "مثل دفعه‌های قبل", tone: "green" },
  name: { label: "از روی شرح", tone: "amber" },
  manual: { label: "انتخاب شما", tone: "blue" },
};

export function ExpenseForm({
  d, ctx, flags, editable, busy, canCreateParty, onChange, onRematch,
}: {
  d: ExpenseDraft;
  ctx: ExpenseCheckContext;
  flags: Flag[];
  editable: boolean;
  busy: boolean;
  canCreateParty: boolean;
  onChange: (d: ExpenseDraft) => void;
  onRematch: (d: ExpenseDraft) => void;
}) {
  const p = d.printed;
  const treasuries = ctx.treasuries.filter((t) => EXPENSE_METHOD_KINDS[d.method].includes(t.kind));
  const total = expenseTotal(d, ctx.vatEnabled);
  const setLine = (i: number, x: Partial<ExpenseLine>) => onChange({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...x } : l)) });
  const setParty = (id: string | null, name: string | null) => onChange({ ...d, partyId: id, partyName: name, partyMatch: id ? "manual" : null });
  const printedInfo = [p.title, p.payeeName, p.billId && `شناسه‌ی قبض ${p.billId}`, p.paymentId && `شناسه‌ی پرداخت ${p.paymentId}`, p.phone, p.nationalId && `شناسه‌ی ملی ${p.nationalId}`].filter(Boolean);
  return (
    <>
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-black">طرف حساب <span className="font-normal text-xs text-gray-400">{d.paid ? "(اختیاری)" : ""}</span></h2>
          {d.partyMatch && <Badge tone={d.partyMatch === "name" ? "amber" : "green"}>{{ id: "شناسه‌ی ملی", phone: "تلفن", name: "شباهت نام", manual: "انتخاب شما", new: "تازه" }[d.partyMatch]}</Badge>}
        </div>
        {printedInfo.length > 0 && <p className="text-[11px] text-gray-500 mb-2 leading-5">روی مدرک: {printedInfo.join(" · ")}</p>}
        {editable ? (
          <PartyPicker value={d.partyId ? { id: d.partyId, code: 0, name: d.partyName ?? "", mobile: null } : null} onChange={(x: PartyOption | null) => setParty(x?.id ?? null, x?.name ?? null)} role="supplier" otherRoles canCreate={canCreateParty} />
        ) : (
          <p className="text-sm font-bold">{d.partyName ?? "—"}</p>
        )}
        {editable && !d.partyId && !!d.partyCandidates?.length && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {d.partyCandidates.map((c) => (
              <button key={c.id} type="button" className={btn.small} onClick={() => setParty(c.id, c.name)}>
                {c.name} <span className="text-gray-400">(کد {faNum(c.code)}، {c.why})</span>
              </button>
            ))}
          </div>
        )}
        <div className="grid sm:grid-cols-2 gap-3 mt-4">
          <div>
            <span className="text-xs font-bold text-gray-500">تاریخ {d.dateText && <span className="font-normal text-gray-400">(روی مدرک {d.dateText})</span>}</span>
            <div className="mt-1"><JalaliDatePicker value={d.date ?? ""} disabled={!editable} onChange={(v) => onChange({ ...d, date: v || null })} /></div>
          </div>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">شماره‌ی قبض / فاکتور</span>
            <input className={`${inputCls} mt-1`} dir="ltr" value={d.docRef ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, docRef: e.target.value || null })} />
          </label>
        </div>
      </Card>

      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-black">بابت (سرفصل هزینه)</h2>
          {editable && (
            <button type="button" className={btn.small} disabled={busy} onClick={() => onRematch(d)} title="سرفصل ردیف‌هایی که دستی انتخاب نشده و طرف حساب دوباره پیشنهاد شود">
              <Wand2 className="w-3.5 h-3.5" /> پیشنهاد دوباره
            </button>
          )}
        </div>
        <div className="space-y-2">
          {d.lines.map((l, i) => {
            const lv = rowLevel(flags, i);
            return (
              <div key={l.key} className={`rounded-xl border border-gray-100 dark:border-white/10 border-r-4 p-2.5 ${LEVEL_CLS[lv]}`}>
                <div className="grid sm:grid-cols-[minmax(0,1fr)_10rem_auto] gap-2 items-start">
                  <input className={inputCls} placeholder="شرح" value={l.description} disabled={!editable} onChange={(e) => setLine(i, { description: e.target.value })} />
                  <AmountInput compact value={l.amount} disabled={!editable} onChange={(v) => setLine(i, { amount: v || "0" })} />
                  {editable && d.lines.length > 1 && (
                    <button type="button" className={btn.small} onClick={() => onChange({ ...d, lines: d.lines.filter((_, j) => j !== i) })} title="حذف ردیف"><Trash2 className="w-3.5 h-3.5" /></button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <div className="flex-1 min-w-[14rem]">
                    {editable ? (
                      <AccountPicker
                        compact
                        value={l.accountId ? ({ id: l.accountId, code: "", name: l.accountName ?? ctx.accounts[l.accountId]?.name ?? "", detailKind: "NONE" } as AccountOption) : null}
                        onChange={(a) => setLine(i, { accountId: a?.id ?? null, accountName: a?.name ?? null, suggested: a ? "manual" : null })}
                      />
                    ) : (
                      <span className="text-xs font-bold">{l.accountName ?? "—"}</span>
                    )}
                  </div>
                  {l.suggested && <Badge tone={SUGGEST_LABEL[l.suggested].tone}>{SUGGEST_LABEL[l.suggested].label}</Badge>}
                </div>
                {editable && !l.accountId && i === 0 && !!d.accountCandidates?.length && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {d.accountCandidates.map((c) => (
                      <button key={c.id} type="button" className={btn.small} onClick={() => setLine(i, { accountId: c.id, accountName: c.name, suggested: "manual" })}>
                        {c.name} <span className="text-gray-400">({c.why})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {editable && (
          <button
            type="button"
            className={`${btn.small} mt-2`}
            onClick={() => onChange({ ...d, lines: [...d.lines, { key: `e${Date.now()}`, description: "", amount: "0", accountId: d.lines[0]?.accountId ?? null, accountName: d.lines[0]?.accountName ?? null, suggested: d.lines[0]?.accountId ? "manual" : null }] })}
          >
            <Plus className="w-3.5 h-3.5" /> ردیف
          </button>
        )}
        <div className="mt-4 space-y-1.5 text-xs">
          {ctx.vatEnabled && (
            <label className="flex items-center justify-between gap-2">
              <span className="text-gray-500">ارزش افزوده‌ی قابل کسر</span>
              <AmountInput className="!w-40" compact value={d.vatAmount} disabled={!editable} onChange={(v) => onChange({ ...d, vatAmount: v || "0" })} />
            </label>
          )}
          <div className="flex justify-between font-bold">
            <span>جمع</span>
            <Money value={total} />
          </div>
          {d.printedTotal && big(d.printedTotal) > 0n && (
            <div className="flex justify-between text-gray-500">
              <span>روی مدرک</span>
              <span className="tabular-nums">{formatAmount(d.printedTotal)}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <span className="text-gray-500">مبلغ روی مدرک: <b>{d.currency === "RIAL" ? "ریال" : "تومان"}</b></span>
            {editable && (
              <button
                type="button"
                className={btn.small}
                onClick={() => {
                  const toRial = d.currency === "TOMAN";
                  onChange({ ...d, currency: toRial ? "RIAL" : "TOMAN", vatAmount: conv(d.vatAmount, toRial)!, printedTotal: conv(d.printedTotal, toRial), lines: d.lines.map((l) => ({ ...l, amount: conv(l.amount, toRial)! })) });
                }}
              >
                {d.currency === "RIAL" ? "مدرک تومان بود" : "مدرک ریال بود (÷ ۱۰)"}
              </button>
            )}
          </div>
        </div>
      </Card>

      <Card className="p-4">
        <h2 className="text-sm font-black mb-3">پرداخت</h2>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {([[true, "پرداخت شده"], [false, "نسیه (بدهی به طرف حساب)"]] as [boolean, string][]).map(([k, label]) => (
            <button key={String(k)} type="button" disabled={!editable} className={`${btn.small} ${d.paid === k ? "!bg-gray-900 !text-white dark:!bg-white dark:!text-gray-900" : ""}`} onClick={() => onChange({ ...d, paid: k })}>
              {label}
            </button>
          ))}
        </div>
        {d.paid ? (
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-bold text-gray-500">روش</span>
              <select className={`${inputCls} mt-1`} value={d.method} disabled={!editable} onChange={(e) => onChange({ ...d, method: e.target.value as ExpenseMethod, treasuryId: null })}>
                {EXPENSE_METHODS.map((m) => <option key={m} value={m}>{EXPENSE_METHOD_LABELS[m]}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-bold text-gray-500">از کدام بانک/صندوق</span>
              <TreasurySelect value={d.treasuryId} list={treasuries} disabled={!editable} onChange={(id) => onChange({ ...d, treasuryId: id })} />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs font-bold text-gray-500">شماره‌ی پیگیری</span>
              <input className={`${inputCls} mt-1`} dir="ltr" value={d.trackingCode ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, trackingCode: e.target.value || null })} />
            </label>
          </div>
        ) : (
          <p className="text-xs text-gray-500">هزینه به بستانکار طرف حساب می‌رود؛ پرداختش بعداً از «پرداخت» ثبت می‌شود.</p>
        )}
        <label className="block mt-3">
          <span className="text-xs font-bold text-gray-500">یادداشت</span>
          <input className={`${inputCls} mt-1`} value={d.note ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, note: e.target.value || null })} />
        </label>
      </Card>
    </>
  );
}

// ── صورت‌حساب بانک ───────────────────────────────────────────────────────

export function StatementForm({
  d, ctx, flags, editable, busy, onChange, onRematch,
}: {
  d: StatementDraft;
  ctx: StatementCheckContext;
  flags: Flag[];
  editable: boolean;
  busy: boolean;
  onChange: (d: StatementDraft) => void;
  onRematch: (d: StatementDraft) => void;
}) {
  const p = d.printed;
  const unit = d.currency === "RIAL" ? "ریال" : "تومان";
  const rows = statementRows(d);
  const breaks = new Set(balanceBreaks(d));
  const deposits = rows.reduce((s, r) => (big(r.amount) > 0n ? s + big(r.amount) : s), 0n);
  const withdrawals = rows.reduce((s, r) => (big(r.amount) < 0n ? s - big(r.amount) : s), 0n);
  const setRow = (i: number, x: Partial<StatementRow>) => onChange({ ...d, rows: d.rows.map((r, j) => (j === i ? { ...r, ...x } : r)) });
  const signedInput = (r: StatementRow, i: number) => {
    const a = big(r.amount);
    const neg = a < 0n;
    return (
      <div className="flex items-center gap-1">
        <button type="button" disabled={!editable} className={`${btn.small} !px-2 ${neg ? "!text-red-600" : "!text-emerald-600"}`} onClick={() => setRow(i, { amount: (-a).toString() })} title="واریز / برداشت">
          {neg ? "برداشت" : "واریز"}
        </button>
        <AmountInput className="!w-36" compact value={(neg ? -a : a).toString()} disabled={!editable} onChange={(v) => setRow(i, { amount: (neg ? -big(v || "0") : big(v || "0")).toString() })} />
      </div>
    );
  };
  return (
    <>
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-black">حساب بانکی</h2>
          {d.treasuryMatch === "card" && <Badge tone="green">از شماره‌ی حساب/کارت</Badge>}
          {d.treasuryMatch === "only" && <Badge tone="amber">تنها حساب بانکی</Badge>}
        </div>
        {(p.bankName || p.accountNo || p.cardNo || p.owner) && (
          <p className="text-[11px] text-gray-500 mb-2 leading-5">روی صورت‌حساب: {[p.bankName, p.accountNo && `حساب ${p.accountNo}`, p.cardNo && `کارت ${p.cardNo}`, p.owner].filter(Boolean).join(" · ")}</p>
        )}
        <TreasurySelect value={d.treasuryId} list={ctx.treasuries} disabled={!editable} onChange={(id) => onChange({ ...d, treasuryId: id, treasuryMatch: id ? "manual" : null })} />
        <p className="text-[11px] text-gray-500 mt-2">
          {ctx.openRecon
            ? <>ردیف‌ها به <Link className="text-blue-600" href={`/admin/accounting/treasury/reconcile/${ctx.openRecon.id}`}>تطبیق باز همین حساب</Link> ({formatJalali(new Date(`${ctx.openRecon.fromDate}T00:00:00.000Z`))} تا {formatJalali(new Date(`${ctx.openRecon.statementDate}T00:00:00.000Z`))}) می‌روند.</>
            : ctx.lastClosed
              ? <>تطبیق تازه‌ای پس از آخرین تطبیق بسته ({formatJalali(new Date(`${ctx.lastClosed.statementDate}T00:00:00.000Z`))}) ساخته می‌شود.</>
              : "اولین تطبیق این حساب ساخته می‌شود."}
          {" "}بعد از ثبت، ردیف‌هایی که با سندهای دفتر جور شوند خودکار تیک می‌خورند.
        </p>
        <div className="grid sm:grid-cols-2 gap-3 mt-4">
          <label className="block">
            <span className="text-xs font-bold text-gray-500">مانده‌ی اول دوره ({unit})</span>
            <AmountInput className="mt-1" compact value={d.openingBalance ?? ""} disabled={!editable} onChange={(v) => onChange({ ...d, openingBalance: v || null })} />
          </label>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">مانده‌ی آخر دوره ({unit})</span>
            <AmountInput className="mt-1" compact value={d.closingBalance ?? ""} disabled={!editable} onChange={(v) => onChange({ ...d, closingBalance: v || null })} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-3 text-xs">
          <span className="text-gray-500">مبلغ‌ها به <b>{unit}</b> (همان روی کاغذ؛ هنگام ثبت تبدیل می‌شود)</span>
          {editable && (
            <button type="button" className={btn.small} onClick={() => onChange({ ...d, currency: d.currency === "RIAL" ? "TOMAN" : "RIAL" })}>
              {d.currency === "RIAL" ? "صورت‌حساب تومان است" : "صورت‌حساب ریال است"}
            </button>
          )}
          {editable && (
            <button type="button" className={btn.small} disabled={busy} onClick={() => onRematch(d)} title="حساب بانکی از روی شماره‌ی حساب/کارت دوباره پیدا شود">
              <Wand2 className="w-3.5 h-3.5" /> تطبیق دوباره
            </button>
          )}
        </div>
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-black">ردیف‌ها ({faNum(rows.length)})</h2>
          <span className="text-[11px] text-gray-500">
            واریز <b className="text-emerald-700">{formatAmount(deposits)}</b> · برداشت <b className="text-red-600">{formatAmount(withdrawals)}</b> {unit}
          </span>
        </div>
        <div className="space-y-1.5">
          {d.rows.map((r, i) => {
            const lv = r.skip ? "green" : rowLevel(flags, i);
            return (
              <div key={r.key} className={`rounded-xl border border-gray-100 dark:border-white/10 border-r-4 p-2 ${r.skip ? "opacity-50" : ""} ${LEVEL_CLS[lv]}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-gray-400 w-6 text-center">{faNum(i + 1)}</span>
                  <div className="w-36">
                    <JalaliDatePicker value={r.date ?? ""} disabled={!editable || r.skip} onChange={(v) => setRow(i, { date: v || null })} />
                  </div>
                  {signedInput(r, i)}
                  <span className={`text-[11px] tabular-nums ${breaks.has(i) ? "text-amber-700 font-bold" : "text-gray-400"}`} title="مانده‌ی چاپ‌شده">
                    {r.balance !== null ? `مانده ${formatAmount(r.balance)}` : ""}
                  </span>
                  {editable && (
                    <label className="mr-auto flex items-center gap-1 text-[11px] text-gray-500 cursor-pointer">
                      <input type="checkbox" className="w-3.5 h-3.5 accent-blue-600" checked={!!r.skip} onChange={(e) => setRow(i, { skip: e.target.checked || undefined })} />
                      کنار بگذار
                    </label>
                  )}
                </div>
                <div className="mt-1.5 grid sm:grid-cols-[minmax(0,1fr)_10rem] gap-2">
                  <input className={`${inputCls} !py-1 text-xs`} placeholder="شرح" value={r.description ?? ""} disabled={!editable || r.skip} onChange={(e) => setRow(i, { description: e.target.value || null })} />
                  <input className={`${inputCls} !py-1 text-xs`} dir="ltr" placeholder="شماره‌ی پیگیری" value={r.refNo ?? ""} disabled={!editable || r.skip} onChange={(e) => setRow(i, { refNo: e.target.value || null })} />
                </div>
                {!r.date && r.dateText && <p className="text-[11px] text-red-600 mt-1">روی کاغذ: {r.dateText}</p>}
              </div>
            );
          })}
        </div>
        <label className="block mt-3">
          <span className="text-xs font-bold text-gray-500">یادداشت (به شرح همه‌ی ردیف‌ها اضافه می‌شود)</span>
          <input className={`${inputCls} mt-1`} value={d.note ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, note: e.target.value || null })} />
        </label>
      </Card>
    </>
  );
}
