"use client";

/**
 * فرم بازبینی فاز ۲ ثبت هوشمند — docs/plans/smart-entry.md «فاز ۲».
 * فایل پرداخت سازمان (هر نفر ← مشتری و قسط) و رسید واریز مشتری (← فاکتور، قسط شخصی یا علی‌الحساب).
 * کنترل‌ها را والد (`SmartReviewClient`) حساب می‌کند و اینجا فقط نشان داده می‌شود.
 */

import { useMemo, useState } from "react";
import { Wand2 } from "lucide-react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { big, type Flag, type FlagLevel } from "@/lib/accounting/smart/draft";
import {
  ORG_ROW_MATCH_LABELS, orgMissing, orgPerParty, orgTotal, RECEIPT_METHOD_LABELS, RECEIPT_METHODS,
  emptyCheque, type ChequeFields, type OrgCheckContext, type OrgDraft, type ReceiptCheckContext, type ReceiptDraft, type ReceiptMethod, type TreasuryOption,
} from "@/lib/accounting/smart/draft-money";
import AmountInput from "../AmountInput";
import PartyPicker, { type PartyOption } from "../PartyPicker";
import { Badge, btn, Card, inputCls, Money } from "../ui";

export const LEVEL_CLS: Record<FlagLevel, string> = {
  red: "border-r-red-500 bg-red-50/60 dark:bg-red-500/5",
  amber: "border-r-amber-400 bg-amber-50/50 dark:bg-amber-500/5",
  green: "border-r-emerald-500",
};

export const rowLevel = (flags: Flag[], i: number): FlagLevel => {
  const mine = flags.filter((f) => f.line === i);
  return mine.some((f) => f.level === "red") ? "red" : mine.some((f) => f.level === "amber") ? "amber" : "green";
};

/** کاغذ ریال بود ↔ تومان: مبلغ‌ها ÷ ۱۰ یا × ۱۰ */
const conv = (s: string | null, toRial: boolean) => (s === null ? null : toRial ? ((big(s) * 2n + 10n) / 20n).toString() : (big(s) * 10n).toString());

export function TreasurySelect({ value, list, disabled, onChange }: { value: string | null; list: TreasuryOption[]; disabled: boolean; onChange: (id: string | null) => void }) {
  return (
    <select className={`${inputCls} mt-1`} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">انتخاب کنید</option>
      {list.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
          {t.tail ? ` (…${t.tail})` : ""}
        </option>
      ))}
    </select>
  );
}

// ── فایل پرداخت سازمان ───────────────────────────────────────────────────

export function OrgForm({
  d, ctx, flags, periods, editable, busy, onChange, onRematch,
}: {
  d: OrgDraft;
  ctx: OrgCheckContext;
  flags: Flag[];
  periods: { value: string; label: string }[];
  editable: boolean;
  busy: boolean;
  onChange: (d: OrgDraft) => void;
  /** سازمان/ماه عوض شد ← سرور افراد را دوباره تطبیق می‌دهد */
  onRematch: (d: OrgDraft) => void;
}) {
  const [showMissing, setShowMissing] = useState(false);
  const [filter, setFilter] = useState<"all" | "problem">("all");
  const people = useMemo(() => Object.entries(ctx.people).map(([id, p]) => ({ id, ...p })).sort((a, b) => a.name.localeCompare(b.name, "fa")), [ctx.people]);
  const missing = orgMissing(d, ctx);
  const per = orgPerParty(d);
  const total = orgTotal(d);
  const expected = [...per.keys()].reduce((s, id) => s + big(ctx.people[id]?.toPay), 0n);
  const patchRow = (i: number, p: Partial<OrgDraft["rows"][number]>) => onChange({ ...d, rows: d.rows.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const periodList = d.period && !periods.some((p) => p.value === d.period) ? [{ value: d.period, label: ctx.periodLabel ?? d.period }, ...periods] : periods;
  const shown = d.rows.map((r, i) => ({ r, i })).filter(({ i }) => filter === "all" || rowLevel(flags, i) !== "green");

  return (
    <>
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-black">سازمان و واریز</h2>
          {d.orgMatch && <Badge tone={d.orgMatch === "rows" ? "amber" : "green"}>{{ name: "نام روی فایل", rows: "از روی افراد فایل", only: "تنها سازمان", manual: "انتخاب شما" }[d.orgMatch]}</Badge>}
        </div>
        {(d.printedOrg || d.periodText) && (
          <p className="text-[11px] text-gray-500 mb-2">روی فایل: {[d.printedOrg, d.periodText && `ماه ${d.periodText}`].filter(Boolean).join(" · ")}</p>
        )}
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs font-bold text-gray-500">سازمان</span>
            <select
              className={`${inputCls} mt-1`}
              value={d.orgId ?? ""}
              disabled={!editable || busy}
              onChange={(e) => {
                const o = ctx.orgs.find((x) => x.id === e.target.value);
                onRematch({ ...d, orgId: o?.id ?? null, orgName: o?.name ?? null, orgMatch: o ? "manual" : null });
              }}
            >
              <option value="">انتخاب کنید</option>
              {ctx.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">قسط کدام ماه</span>
            <select className={`${inputCls} mt-1`} value={d.period ?? ""} disabled={!editable || busy} onChange={(e) => onRematch({ ...d, period: e.target.value || null })}>
              <option value="">انتخاب کنید</option>
              {periodList.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          <div>
            <span className="text-xs font-bold text-gray-500">تاریخ واریز {d.dateText && <span className="font-normal text-gray-400">(روی فایل {d.dateText})</span>}</span>
            <div className="mt-1"><JalaliDatePicker value={d.date ?? ""} disabled={!editable} onChange={(v) => onChange({ ...d, date: v || null })} /></div>
          </div>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">واریز به بانک</span>
            <TreasurySelect value={d.treasuryId} list={ctx.treasuries} disabled={!editable} onChange={(id) => onChange({ ...d, treasuryId: id })} />
          </label>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">شماره‌ی پیگیری واریز (اختیاری)</span>
            <input className={`${inputCls} mt-1`} value={d.trackingCode ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, trackingCode: e.target.value || null })} />
          </label>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">جمع روی فایل / فیش (برای کنترل)</span>
            <AmountInput className="mt-1" compact value={d.printedTotal ?? ""} disabled={!editable} onChange={(v) => onChange({ ...d, printedTotal: v || null })} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <span className="text-xs text-gray-500">مبلغ‌های روی فایل: <b>{d.currency === "RIAL" ? "ریال" : "تومان"}</b> (اینجا همه تومان)</span>
          {editable && (
            <button
              type="button"
              className={btn.small}
              onClick={() => {
                const toRial = d.currency === "TOMAN";
                onChange({ ...d, currency: toRial ? "RIAL" : "TOMAN", printedTotal: conv(d.printedTotal, toRial), rows: d.rows.map((r) => ({ ...r, amount: conv(r.amount, toRial)! })) });
              }}
            >
              {d.currency === "RIAL" ? "فایل تومان بود" : "فایل ریال بود (÷ ۱۰)"}
            </button>
          )}
          {editable && (
            <button type="button" className={btn.small} disabled={busy} onClick={() => onRematch(d)} title="افرادی که دستی انتخاب نشده‌اند دوباره تطبیق داده شوند">
              <Wand2 className="w-3.5 h-3.5" /> تطبیق دوباره
            </button>
          )}
        </div>
      </Card>

      <Card className="p-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 pb-2">
          <h2 className="text-sm font-black">افراد فایل ({faNum(d.rows.filter((r) => !r.skip).length)})</h2>
          <div className="flex gap-1">
            <button type="button" className={`${btn.small} ${filter === "all" ? "!bg-gray-900 !text-white dark:!bg-white dark:!text-gray-900" : ""}`} onClick={() => setFilter("all")}>همه</button>
            <button type="button" className={`${btn.small} ${filter === "problem" ? "!bg-gray-900 !text-white dark:!bg-white dark:!text-gray-900" : ""}`} onClick={() => setFilter("problem")}>فقط زرد و قرمز</button>
          </div>
        </div>
        {!d.rows.length && <p className="px-4 pb-4 text-xs text-gray-400">ردیفی از فایل خوانده نشد. اگر اکسل است، ستون «مبلغ» و یکی از «کد پرسنلی»، «کد ملی»، «موبایل» یا «نام» را داشته باشد.</p>}
        <div className="divide-y divide-gray-100 dark:divide-white/5">
          {shown.map(({ r, i }) => {
            const p = r.partyId ? ctx.people[r.partyId] : null;
            const mine = flags.filter((f) => f.line === i && f.level !== "green");
            return (
              <div key={r.key} className={`px-4 py-2.5 border-r-4 ${r.skip ? "opacity-50 border-r-gray-300" : LEVEL_CLS[rowLevel(flags, i)]}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-gray-400 w-8">{faNum(i + 1)}</span>
                  <span className="text-xs text-gray-600 dark:text-gray-300 min-w-0 flex-1">{r.text || "—"}</span>
                  <div className="w-36">
                    <AmountInput compact value={r.amount} disabled={!editable || r.skip} onChange={(v) => patchRow(i, { amount: v || "0" })} />
                  </div>
                  {editable && <button type="button" className={btn.small} onClick={() => patchRow(i, { skip: !r.skip })}>{r.skip ? "ثبت شود" : "کنار بگذار"}</button>}
                </div>
                {!r.skip && (
                  <div className="flex flex-wrap items-center gap-2 mt-1.5 mr-10">
                    <span className="text-xs">←</span>
                    {editable ? (
                      <select
                        className={`${inputCls} !w-auto !py-1 text-xs`}
                        value={r.partyId ?? ""}
                        onChange={(e) => {
                          const x = people.find((pp) => pp.id === e.target.value);
                          patchRow(i, { partyId: x?.id ?? null, partyName: x?.name ?? null, by: x ? "manual" : null });
                        }}
                      >
                        <option value="">{r.partyId && !p ? r.partyName : "مشتری را انتخاب کنید"}</option>
                        {people.map((pp) => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
                      </select>
                    ) : (
                      <span className="text-xs font-bold text-blue-700 dark:text-blue-400">{r.partyName ?? "—"}</span>
                    )}
                    {r.by && <Badge tone={r.by === "name" ? "amber" : r.by === "manual" ? "blue" : "green"}>{ORG_ROW_MATCH_LABELS[r.by]}</Badge>}
                    {p && <span className="text-[11px] text-gray-500">قابل دریافت این ماه {formatAmount(p.toPay)} · مانده‌ی کل {formatAmount(p.open)}</span>}
                  </div>
                )}
                {mine.map((f, k) => (
                  <p key={k} className={`text-[11px] mt-1 mr-10 ${f.level === "red" ? "text-red-600 font-bold" : "text-amber-700 dark:text-amber-400"}`}>• {f.msg.replace(/^ردیف [۰-۹]+: /, "")}</p>
                ))}
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="p-4">
        <div className="rounded-xl bg-gray-50 dark:bg-white/5 p-3 text-xs space-y-1.5">
          <div className="flex justify-between"><span className="text-gray-500">تعداد نفر</span><span>{faNum(per.size)}</span></div>
          <div className="flex justify-between"><span className="text-gray-500">قابل دریافت همین افراد در {ctx.periodLabel ?? "این ماه"}</span><Money value={expected.toString()} /></div>
          <div className="flex justify-between font-black text-sm pt-1.5 border-t border-gray-200 dark:border-white/10">
            <span>جمع دریافت از سازمان</span>
            <Money value={total.toString()} tone={d.printedTotal && big(d.printedTotal) === total ? "green" : undefined} />
          </div>
        </div>
        {missing.length > 0 && (
          <div className="mt-3">
            <button type="button" className="text-xs font-bold text-amber-700 dark:text-amber-400" onClick={() => setShowMissing((x) => !x)}>
              {faNum(missing.length)} نفر قسط این ماه دارند و در فایل نیستند {showMissing ? "▲" : "▼"}
            </button>
            {showMissing && (
              <ul className="mt-2 text-[11px] text-gray-600 dark:text-gray-300 space-y-0.5 max-h-60 overflow-auto">
                {missing.map((m) => <li key={m.partyId}>{m.name} — {formatAmount(m.toPay)}</li>)}
              </ul>
            )}
            <label className="flex items-center gap-2 mt-2 text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer">
              <input type="checkbox" className="w-4 h-4 accent-blue-600" checked={d.gapMissing} disabled={!editable} onChange={(e) => onChange({ ...d, gapMissing: e.target.checked })} />
              برای این افراد «کسر نشد» ثبت شود (در گزارش کسری و نامه‌ی ماه بعد می‌آیند)
            </label>
          </div>
        )}
        <label className="block mt-3">
          <span className="text-xs font-bold text-gray-500">یادداشت</span>
          <input className={`${inputCls} mt-1`} value={d.note ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, note: e.target.value || null })} />
        </label>
      </Card>
    </>
  );
}

// ── رسید واریز مشتری ─────────────────────────────────────────────────────

const METHOD_KINDS: Record<ReceiptMethod, string[]> = { CARD_TRANSFER: ["BANK"], BANK_TRANSFER: ["BANK"], POS: ["POS", "BANK"], CASH: ["CASH"] };

export function ReceiptForm({
  d, ctx, editable, busy, canCreateParty, onChange, onRematch,
}: {
  d: ReceiptDraft;
  ctx: ReceiptCheckContext;
  editable: boolean;
  busy: boolean;
  canCreateParty: boolean;
  onChange: (d: ReceiptDraft) => void;
  onRematch: (d: ReceiptDraft) => void;
}) {
  const p = d.printed;
  const treasuries = ctx.treasuries.filter((t) => METHOD_KINDS[d.method].includes(t.kind));
  const amount = big(d.amount);
  const pay = d.kind === "PAYMENT";
  const cheque = d.kind === "CHEQUE";
  const ch = d.cheque ?? emptyCheque();
  const setCheque = (x: Partial<ChequeFields>) => onChange({ ...d, cheque: { ...ch, ...x } });
  const setParty = (id: string | null, name: string | null) => onChange({ ...d, partyId: id, partyName: name, partyMatch: id ? "manual" : null, invoiceIds: [], installmentId: null, target: "INVOICES" });
  return (
    <>
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-black">{pay ? "گیرنده" : cheque ? "چک از طرف" : "واریزکننده"}</h2>
          {d.partyMatch && <Badge tone={d.partyMatch === "mobile" || d.partyMatch === "manual" ? "green" : "amber"}>{{ mobile: "موبایل", name: "شباهت نام", amount: "از روی مبلغ", manual: "انتخاب شما" }[d.partyMatch]}</Badge>}
        </div>
        {pay && (p.payeeName || p.destCard || p.destAccount) && (
          <p className="text-[11px] text-gray-500 mb-2 leading-5">
            روی رسید: {[p.payeeName, p.destCard && `کارت مقصد ${p.destCard}`, p.destAccount && `حساب ${p.destAccount}`, p.bankName, p.time && `ساعت ${p.time}`].filter(Boolean).join(" · ")}
          </p>
        )}
        {cheque && (ch.ownerName || p.payerName) && (
          <p className="text-[11px] text-gray-500 mb-2 leading-5">روی چک: {[ch.ownerName && `صاحب حساب ${ch.ownerName}`, p.payerName && p.payerName !== ch.ownerName && `در وجه/از ${p.payerName}`].filter(Boolean).join(" · ")}</p>
        )}
        {!pay && !cheque && (p.payerName || p.payerCard || p.payerMobile || p.bankName) && (
          <p className="text-[11px] text-gray-500 mb-2 leading-5">
            روی رسید: {[p.payerName, p.payerCard && `کارت ${p.payerCard}`, p.payerMobile, p.bankName, p.time && `ساعت ${p.time}`].filter(Boolean).join(" · ")}
          </p>
        )}
        {editable ? (
          <PartyPicker value={d.partyId ? { id: d.partyId, code: 0, name: d.partyName ?? "", mobile: null } : null} onChange={(x: PartyOption | null) => setParty(x?.id ?? null, x?.name ?? null)} role={pay ? "supplier" : "customer"} otherRoles canCreate={canCreateParty} />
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
          <label className="block">
            <span className="text-xs font-bold text-gray-500">مبلغ</span>
            <AmountInput className="mt-1" compact value={d.amount} disabled={!editable} onChange={(v) => onChange({ ...d, amount: v || "0" })} />
          </label>
          <div>
            <span className="text-xs font-bold text-gray-500">{cheque ? "تاریخ دریافت چک" : pay ? "تاریخ پرداخت" : "تاریخ واریز"} {d.dateText && !cheque && <span className="font-normal text-gray-400">(روی رسید {d.dateText})</span>}</span>
            <div className="mt-1"><JalaliDatePicker value={d.date ?? ""} disabled={!editable} onChange={(v) => onChange({ ...d, date: v || null })} /></div>
          </div>
          {cheque && (
            <>
              <div>
                <span className="text-xs font-bold text-gray-500">سررسید {ch.dueText && <span className="font-normal text-gray-400">(روی چک {ch.dueText})</span>}</span>
                <div className="mt-1"><JalaliDatePicker value={ch.dueDate ?? ""} disabled={!editable} onChange={(v) => setCheque({ dueDate: v || null })} /></div>
              </div>
              <label className="block">
                <span className="text-xs font-bold text-gray-500">شماره‌ی چک (سریال)</span>
                <input className={`${inputCls} mt-1`} dir="ltr" value={ch.serialNo ?? ""} disabled={!editable} onChange={(e) => setCheque({ serialNo: e.target.value || null })} />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-gray-500">شناسه‌ی صیادی (۱۶ رقم)</span>
                <input className={`${inputCls} mt-1`} dir="ltr" maxLength={20} value={ch.sayadId ?? ""} disabled={!editable} onChange={(e) => setCheque({ sayadId: e.target.value || null })} />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-gray-500">بانک</span>
                <input className={`${inputCls} mt-1`} value={ch.bankName ?? ""} disabled={!editable} onChange={(e) => setCheque({ bankName: e.target.value || null })} />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-gray-500">شعبه</span>
                <input className={`${inputCls} mt-1`} value={ch.branch ?? ""} disabled={!editable} onChange={(e) => setCheque({ branch: e.target.value || null })} />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-bold text-gray-500">صاحب حساب</span>
                <input className={`${inputCls} mt-1`} value={ch.ownerName ?? ""} disabled={!editable} onChange={(e) => setCheque({ ownerName: e.target.value || null })} />
              </label>
              <p className="sm:col-span-2 text-[11px] text-gray-500">چک دریافتی در «چک‌های در جریان» ثبت می‌شود؛ خواباندن به حساب و وصول از صفحه‌ی چک‌ها.</p>
            </>
          )}
          {!cheque && (<>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">شماره‌ی پیگیری</span>
            <input className={`${inputCls} mt-1`} dir="ltr" value={d.trackingCode ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, trackingCode: e.target.value || null })} />
          </label>
          <label className="block">
            <span className="text-xs font-bold text-gray-500">روش</span>
            <select className={`${inputCls} mt-1`} value={d.method} disabled={!editable} onChange={(e) => onChange({ ...d, method: e.target.value as ReceiptMethod, treasuryId: null, treasuryMatch: null })}>
              {RECEIPT_METHODS.map((m) => <option key={m} value={m}>{RECEIPT_METHOD_LABELS[m]}</option>)}
            </select>
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-bold text-gray-500">
              {pay ? "از کدام بانک/صندوق رفت" : "به کدام بانک/صندوق رسید"}
              {!pay && (p.destCard || p.destAccount) && <span className="font-normal text-gray-400"> (مقصد روی رسید {p.destCard ?? p.destAccount})</span>}
              {pay && p.payerCard && <span className="font-normal text-gray-400"> (کارت مبدأ روی رسید {p.payerCard})</span>}
              {d.treasuryMatch === "card" && <span className="font-normal text-emerald-600"> — از شماره‌ی کارت/حساب</span>}
            </span>
            <TreasurySelect value={d.treasuryId} list={treasuries} disabled={!editable} onChange={(id) => onChange({ ...d, treasuryId: id, treasuryMatch: id ? "manual" : null })} />
          </label>
          </>)}
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <span className="text-xs text-gray-500">مبلغ روی رسید: <b>{d.currency === "RIAL" ? "ریال" : "تومان"}</b></span>
          {editable && (
            <button type="button" className={btn.small} onClick={() => { const toRial = d.currency === "TOMAN"; onChange({ ...d, currency: toRial ? "RIAL" : "TOMAN", amount: conv(d.amount, toRial)! }); }}>
              {d.currency === "RIAL" ? `${cheque ? "چک" : "رسید"} تومان بود` : `${cheque ? "چک" : "رسید"} ریال بود (÷ ۱۰)`}
            </button>
          )}
          {editable && (
            <button type="button" className={btn.small} disabled={busy} onClick={() => onRematch(d)} title="طرف حساب و بانکی که دستی انتخاب نشده دوباره پیدا شود">
              <Wand2 className="w-3.5 h-3.5" /> تطبیق دوباره
            </button>
          )}
        </div>
      </Card>

      {d.partyId && (
        <Card className="p-4">
          <h2 className="text-sm font-black mb-3">بابت</h2>
          <div className="flex flex-wrap gap-1.5 mb-3">
            {(
              [
                ["INVOICES", `فاکتورهای باز (${faNum(ctx.open.length)})`],
                ...(ctx.installments.length && d.kind === "RECEIPT" ? [["INSTALLMENT", `قسط (${faNum(ctx.installments.length)})`]] : []),
                ["ACCOUNT", "علی‌الحساب"],
              ] as [ReceiptDraft["target"], string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                disabled={!editable}
                className={`${btn.small} ${d.target === k ? "!bg-gray-900 !text-white dark:!bg-white dark:!text-gray-900" : ""}`}
                onClick={() => onChange({ ...d, target: k, installmentId: k === "INSTALLMENT" ? d.installmentId ?? ctx.installments[0]?.id ?? null : null })}
              >
                {label}
              </button>
            ))}
          </div>

          {d.target === "INVOICES" && (
            ctx.open.length ? (
              <>
                <p className="text-[11px] text-gray-500 mb-2">{d.invoiceIds.length ? "به ترتیب انتخاب تسویه می‌شود؛ زیادی علی‌الحساب می‌ماند." : "هیچ‌کدام را انتخاب نکنید تا از قدیمی‌ترین فاکتور تسویه شود."}</p>
                <div className="space-y-1">
                  {ctx.open.map((o) => {
                    const on = d.invoiceIds.includes(o.id);
                    return (
                      <label key={o.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs cursor-pointer ${big(o.open) === amount ? "bg-emerald-50 dark:bg-emerald-500/10" : "bg-gray-50 dark:bg-white/5"}`}>
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-blue-600"
                          checked={on}
                          disabled={!editable}
                          onChange={() => onChange({ ...d, invoiceIds: on ? d.invoiceIds.filter((x) => x !== o.id) : [...d.invoiceIds, o.id] })}
                        />
                        <span className="font-bold">فاکتور {o.number ? faNum(o.number) : "—"}</span>
                        <span className="text-gray-500">{formatJalali(new Date(`${o.date}T00:00:00.000Z`))}</span>
                        <span className="mr-auto">مانده <Money value={o.open} /></span>
                      </label>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-xs text-gray-500">{pay ? "فاکتور خرید بازی ندارد؛ مبلغ علی‌الحساب (پیش‌پرداخت به این شخص) ثبت می‌شود." : "فاکتور فروش بازی ندارد؛ مبلغ علی‌الحساب (بستانکار مشتری) ثبت می‌شود."}</p>
            )
          )}

          {d.target === "INSTALLMENT" && (
            <div className="space-y-1">
              {ctx.installments.map((i) => (
                <label key={i.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs cursor-pointer ${big(i.open) === amount ? "bg-emerald-50 dark:bg-emerald-500/10" : "bg-gray-50 dark:bg-white/5"}`}>
                  <input type="radio" name="inst" className="w-4 h-4 accent-blue-600" checked={d.installmentId === i.id} disabled={!editable} onChange={() => onChange({ ...d, installmentId: i.id })} />
                  <span className="font-bold">قسط {faNum(i.seq)} از {faNum(i.months)}</span>
                  <span className="text-gray-500">قرارداد {faNum(i.contract)} · {i.orgName} · سررسید {formatJalali(new Date(`${i.dueDate}T00:00:00.000Z`))}</span>
                  <span className="mr-auto">مانده <Money value={i.open} /></span>
                </label>
              ))}
              <p className="text-[11px] text-gray-400 mt-1">زیادی مبلغ به قسط‌های بعدی همین مشتری می‌نشیند.</p>
            </div>
          )}

          {d.target === "ACCOUNT" && <p className="text-xs text-gray-500">{pay ? "بی‌تخصیص به فاکتور؛ بدهی ما به این شخص کم می‌شود." : "بی‌تخصیص به فاکتور؛ مانده‌ی حساب مشتری کم می‌شود."}</p>}
        </Card>
      )}

      <Card className="p-4">
        <label className="block">
          <span className="text-xs font-bold text-gray-500">شرح</span>
          <input className={`${inputCls} mt-1`} value={d.note ?? ""} disabled={!editable} onChange={(e) => onChange({ ...d, note: e.target.value || null })} />
        </label>
      </Card>
    </>
  );
}
