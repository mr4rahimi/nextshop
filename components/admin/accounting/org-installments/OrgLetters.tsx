"use client";

/**
 * اقساط سازمانی — نامه‌ی رسمی ماهانه به سازمان: پیش‌نویس خودکار، ویرایش، ذخیره با شماره، چاپ؛ و تنظیمات متن پیش‌فرض.
 * docs/plans/org-installments.md بخش ۸
 */

import { useEffect, useState } from "react";
import { FileText, Printer, RefreshCw, Settings2 } from "lucide-react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { api, btn, ErrorText, Field, inputCls, Sheet } from "../ui";
import { B, Mini, periodFa } from "./shared";

interface Row {
  name: string;
  employeeCode: string | null;
  nationalId: string | null;
  contract: number;
  buyDate: string;
  total: string;
  seq: number | null;
  months: number;
  due: string;
  overdue: string;
  sum: string;
  net: string;
}
interface Draft {
  org: { id: string; name: string; commissionBp: number };
  period: string;
  label: string;
  recipient: string;
  subject: string;
  body: string;
  closing: string;
  rows: Row[];
  totalGross: string;
  totalNet: string;
  due: string;
  overdue: string;
  people: number;
  previous: { id: string; number: number; createdAt: string }[];
}
interface Saved {
  letter: { id: string; number: number; numberText: string; period: string; label: string; date: string; recipient: string; subject: string; body: string; closing: string; rows: Row[]; totalGross: string; totalNet: string; overdue: string; people: number; voidedAt: string | null; org: { id: string; name: string } };
}
interface Placeholder {
  key: string;
  desc: string;
}

/** ماه‌های قابل انتخاب: سه ماه قبل تا دو ماه بعد */
function nearPeriods(center: string) {
  const [y, m] = center.split("-").map(Number);
  const out: string[] = [];
  for (let d = -3; d <= 2; d++) {
    const t = y * 12 + (m - 1) + d;
    out.push(`${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}

const dayStr = (iso: string) => iso.slice(0, 10);

export function LetterSheet({ orgId, period: p0, letterId, canSettings, onClose, onSaved }: { orgId: string; period?: string; letterId?: string; canSettings: boolean; onClose: () => void; onSaved: () => void }) {
  const [period, setPeriod] = useState(p0 ?? "");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<Saved["letter"] | null>(null);
  const [f, setF] = useState({ recipient: "", subject: "", body: "", closing: "", date: "" });
  const [ph, setPh] = useState<Placeholder[]>([]);
  const [showRows, setShowRows] = useState(false);
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    if (letterId) {
      api<Saved>(`/api/admin/accounting/installment-orgs/letters/${letterId}`)
        .then((r) => {
          if (!live) return;
          setSaved(r.letter);
          setF({ recipient: r.letter.recipient, subject: r.letter.subject, body: r.letter.body, closing: r.letter.closing, date: dayStr(r.letter.date) });
        })
        .catch((e) => live && setError(e.message));
    } else if (period) {
      setDraft(null);
      api<{ draft: Draft; placeholders: Placeholder[] }>(`/api/admin/accounting/installment-orgs/${orgId}/letters?period=${period}`)
        .then((r) => {
          if (!live) return;
          setDraft(r.draft);
          setPh(r.placeholders);
          setF((x) => ({ recipient: r.draft.recipient, subject: r.draft.subject, body: r.draft.body, closing: r.draft.closing, date: x.date }));
        })
        .catch((e) => live && setError(e.message));
    }
    return () => {
      live = false;
    };
  }, [orgId, period, letterId, tick]);

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const src = saved ?? draft;
  const rows = src?.rows ?? [];

  async function save(print: boolean, refresh = false) {
    setBusy(true);
    setError(null);
    // پنجره را همین الان (هم‌زمان با کلیک) باز می‌کنیم تا مرورگر جلویش را نگیرد
    const w = print ? window.open("about:blank", "_blank") : null;
    try {
      let id = saved?.id;
      if (saved) {
        await api(`/api/admin/accounting/installment-orgs/letters/${saved.id}`, { method: "PATCH", json: { ...f, date: f.date || null, refresh } });
      } else {
        const r = await api<{ letter: { id: string } }>(`/api/admin/accounting/installment-orgs/${orgId}/letters`, { method: "POST", json: { ...f, period, date: f.date || null } });
        id = r.letter.id;
      }
      if (w && id) w.location.href = `/admin/accounting/installment-orgs/letters/${id}/print?auto=1`;
      if (refresh) {
        setTick((t) => t + 1);
        setBusy(false);
        return;
      }
      onSaved();
    } catch (e) {
      w?.close();
      setError(e instanceof Error ? e.message : "ذخیره نشد");
      setBusy(false);
    }
  }
  async function voidIt() {
    if (!saved || !window.confirm(`نامه‌ی ${saved.numberText} باطل شود؟ (شماره‌اش دوباره استفاده نمی‌شود)`)) return;
    setBusy(true);
    try {
      await api(`/api/admin/accounting/installment-orgs/letters/${saved.id}`, { method: "POST" });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
      setBusy(false);
    }
  }

  const title = saved ? `نامه‌ی ${saved.numberText} — ${saved.label}` : `نامه‌ی اقساط ${period ? periodFa(period) : ""}`;
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      help="accountingOrgInstallments"
      wide
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => save(true)} disabled={busy || !src || (!saved && !rows.length)} className={btn.primary}>
            <Printer className="h-4 w-4" aria-hidden /> {saved ? "ذخیره و چاپ" : "ذخیره با شماره و چاپ"}
          </button>
          <button onClick={() => save(false)} disabled={busy || !src || (!saved && !rows.length)} className={btn.soft}>
            ذخیره
          </button>
          {saved && (
            <>
              <button onClick={() => save(false, true)} disabled={busy} className={btn.soft} title="جدول و جمع‌ها از وضع امروز؛ متن دست نمی‌خورد">
                <RefreshCw className="h-4 w-4" aria-hidden /> به‌روزرسانی جدول
              </button>
              <button onClick={voidIt} disabled={busy} className={`${btn.danger} mr-auto`}>
                ابطال نامه
              </button>
            </>
          )}
        </div>
      }
    >
      {!src ? (
        error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">در حال آماده کردن…</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            {!saved && (
              <Field label="ماه">
                <select value={period} onChange={(e) => setPeriod(e.target.value)} className={inputCls}>
                  {nearPeriods(p0 ?? period).map((x) => (
                    <option key={x} value={x}>
                      {periodFa(x)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="تاریخ نامه">
              <JalaliDatePicker value={f.date} onChange={(v: string) => setF((x) => ({ ...x, date: v }))} placeholder="امروز" />
            </Field>
            {canSettings && (
              <button onClick={() => setSettings(true)} className={`${btn.small} mb-1`}>
                <Settings2 className="h-3.5 w-3.5" aria-hidden /> متن پیش‌فرض، امضا و حساب واریز
              </button>
            )}
          </div>
          {draft && draft.previous.length > 0 && !saved && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              برای {draft.label} قبلاً نامه‌ی {draft.previous.map((x) => faNum(x.number)).join("، ")} ساخته شده؛ این یکی شماره‌ی تازه می‌گیرد. برای اصلاح همان نامه از زبانه‌ی «نامه‌ها» ویرایشش کنید.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Mini label="نفرات" value={faNum(src.people)} />
            <Mini label="جمع کسر از حقوق" value={formatAmount(B(src.totalGross))} />
            {B(src.overdue) > 0n && <Mini label="از آن، معوق قبلی" value={formatAmount(B(src.overdue))} tone="red" />}
            {B(src.totalNet) !== B(src.totalGross) && <Mini label="واریز به فروشگاه" value={formatAmount(B(src.totalNet))} tone="green" />}
          </div>
          {!rows.length && <p className="rounded-xl bg-gray-50 px-3 py-2 text-xs font-bold text-gray-500 dark:bg-white/5">برای این ماه قسطی برای کسر نیست.</p>}

          <Field label="گیرنده">
            <input value={f.recipient} onChange={set("recipient")} className={inputCls} />
          </Field>
          <Field label="موضوع">
            <input value={f.subject} onChange={set("subject")} className={inputCls} />
          </Field>
          <Field label="متن نامه" hint="هر چه این‌جا بنویسید همان چاپ می‌شود؛ جدول افراد جدا در پیوست می‌آید">
            <textarea value={f.body} onChange={set("body")} rows={9} className={`${inputCls} leading-7`} />
          </Field>
          <Field label="پایان نامه">
            <input value={f.closing} onChange={set("closing")} className={inputCls} />
          </Field>

          {rows.length > 0 && (
            <div className="rounded-xl border border-gray-100 dark:border-white/5">
              <button onClick={() => setShowRows((v) => !v)} className="flex w-full items-center justify-between px-3 py-2 text-xs font-black text-gray-600 dark:text-gray-300">
                <span>
                  <FileText className="ml-1 inline h-3.5 w-3.5" aria-hidden /> جدول پیوست ({faNum(rows.length)} ردیف)
                </span>
                <span className="text-blue-600">{showRows ? "بستن" : "دیدن"}</span>
              </button>
              {showRows && (
                <div className="max-h-80 overflow-auto border-t border-gray-100 dark:border-white/5">
                  <table className="w-full min-w-[640px] text-xs">
                    <thead className="sticky top-0 bg-gray-50 text-[10px] text-gray-500 dark:bg-gray-800">
                      <tr>
                        <th className="px-2 py-1.5 text-right">نام</th>
                        <th className="px-2 py-1.5 text-right">پرسنلی</th>
                        <th className="px-2 py-1.5 text-right">قرارداد / خرید</th>
                        <th className="px-2 py-1.5 text-right">قسط</th>
                        <th className="px-2 py-1.5 text-left">این ماه</th>
                        <th className="px-2 py-1.5 text-left">معوق</th>
                        <th className="px-2 py-1.5 text-left">جمع کسر</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                      {rows.map((r, i) => (
                        <tr key={`${r.contract}-${i}`}>
                          <td className="px-2 py-1.5 font-bold">{r.name}</td>
                          <td className="px-2 py-1.5">{r.employeeCode ? faNum(r.employeeCode) : "—"}</td>
                          <td className="px-2 py-1.5">
                            {faNum(r.contract)} · {formatJalali(new Date(r.buyDate))} · {formatAmount(B(r.total))}
                          </td>
                          <td className="px-2 py-1.5">{r.seq ? `${faNum(r.seq)} از ${faNum(r.months)}` : "—"}</td>
                          <td className="px-2 py-1.5 text-left tabular-nums">{B(r.due) > 0n ? formatAmount(B(r.due)) : "—"}</td>
                          <td className="px-2 py-1.5 text-left tabular-nums text-red-600">{B(r.overdue) > 0n ? formatAmount(B(r.overdue)) : "—"}</td>
                          <td className="px-2 py-1.5 text-left font-black tabular-nums">{formatAmount(B(r.sum))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          {ph.length > 0 && !saved && (
            <details className="text-[11px] text-gray-500">
              <summary className="cursor-pointer font-bold">جای‌نگهدارهای متن پیش‌فرض</summary>
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                {ph.map((p) => (
                  <span key={p.key}>
                    <code className="rounded bg-gray-100 px-1 dark:bg-white/10">{p.key}</code> {p.desc}
                  </span>
                ))}
              </div>
            </details>
          )}
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {settings && (
        <LetterSettingsSheet
          onClose={() => setSettings(false)}
          onSaved={() => {
            setSettings(false);
            if (!saved) setTick((t) => t + 1);
          }}
        />
      )}
    </Sheet>
  );
}

// ── تنظیمات نامه ─────────────────────────────────────────────────────────

interface LS {
  numberPrefix: string;
  bismillah: boolean;
  subject: string;
  body: string;
  closing: string;
  signerName: string;
  signerTitle: string;
  bankInfo: string;
  cc: string;
  table: "attachment" | "inline";
  showStamp: boolean;
  showSignature: boolean;
}

export function LetterSettingsSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<LS | null>(null);
  const [defaults, setDefaults] = useState<LS | null>(null);
  const [ph, setPh] = useState<Placeholder[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ settings: LS; defaults: LS; placeholders: Placeholder[] }>("/api/admin/accounting/installment-orgs/letter-settings")
      .then((r) => {
        setS(r.settings);
        setDefaults(r.defaults);
        setPh(r.placeholders);
      })
      .catch((e) => setError(e.message));
  }, []);
  const set = (k: keyof LS) => (e: { target: { value: string } }) => setS((x) => (x ? { ...x, [k]: e.target.value } : x));
  const tog = (k: "bismillah" | "showStamp" | "showSignature") => (e: { target: { checked: boolean } }) => setS((x) => (x ? { ...x, [k]: e.target.checked } : x));
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/accounting/installment-orgs/letter-settings", { method: "PUT", json: s });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ذخیره نشد");
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title="تنظیمات نامه‌ی ماهانه"
      help="accountingOrgInstallments"
      wide
      footer={
        <button onClick={save} disabled={busy || !s} className={`${btn.primary} w-full`}>
          {busy ? "…" : "ذخیره"}
        </button>
      }
    >
      {!s ? (
        error ? <ErrorText>{error}</ErrorText> : <p className="text-xs text-gray-400">…</p>
      ) : (
        <div className="space-y-3">
          <p className="text-xs leading-6 text-gray-500">
            این متن برای همه‌ی سازمان‌ها پیش‌فرض است؛ هر سازمان می‌تواند در «شرایط» گیرنده و متن ویژه‌ی خودش را داشته باشد. سربرگ (نام، نشانی و تلفن فروشگاه) و تصویر مهر و امضا از <b>تنظیمات حسابداری ← اطلاعات کسب‌وکار</b> می‌آید.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="نام امضاکننده">
              <input value={s.signerName} onChange={set("signerName")} className={inputCls} placeholder="مثلاً الیاس سزاوار" />
            </Field>
            <Field label="سمت">
              <input value={s.signerTitle} onChange={set("signerTitle")} className={inputCls} />
            </Field>
            <Field label="حساب واریز" hint="در جای‌نگهدار {حساب}">
              <input value={s.bankInfo} onChange={set("bankInfo")} className={inputCls} placeholder="شبای IR… بانک … به نام …" />
            </Field>
            <Field label="پیشوند شماره‌ی نامه" hint="مثلاً «ف/» ← ف/۱۲">
              <input value={s.numberPrefix} onChange={set("numberPrefix")} className={inputCls} />
            </Field>
          </div>
          <Field label="موضوع پیش‌فرض">
            <input value={s.subject} onChange={set("subject")} className={inputCls} />
          </Field>
          <Field label="متن پیش‌فرض">
            <textarea value={s.body} onChange={set("body")} rows={8} className={`${inputCls} leading-7`} />
          </Field>
          <Field label="پایان نامه">
            <input value={s.closing} onChange={set("closing")} className={inputCls} />
          </Field>
          <Field label="رونوشت" hint="هر خط یک گیرنده؛ خالی = بی رونوشت">
            <textarea value={s.cc} onChange={set("cc")} rows={2} className={inputCls} placeholder="مثلاً بایگانی" />
          </Field>
          <div className="flex flex-wrap gap-4 text-sm font-bold">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={s.bismillah} onChange={tog("bismillah")} className="h-4 w-4" /> «بسمه تعالی» بالای نامه
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={s.showSignature} onChange={tog("showSignature")} className="h-4 w-4" /> تصویر امضا
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={s.showStamp} onChange={tog("showStamp")} className="h-4 w-4" /> تصویر مهر
            </label>
          </div>
          <Field label="جدول افراد">
            <select value={s.table} onChange={set("table")} className={inputCls}>
              <option value="attachment">پیوست جدا (صفحه‌ی بعد)</option>
              <option value="inline">زیر متن نامه</option>
            </select>
          </Field>
          {defaults && (
            <button type="button" onClick={() => setS((x) => (x ? { ...x, subject: defaults.subject, body: defaults.body, closing: defaults.closing } : x))} className="text-xs font-bold text-blue-600">
              برگرداندن متن به پیش‌فرض
            </button>
          )}
          <details className="text-[11px] text-gray-500" open>
            <summary className="cursor-pointer font-bold">جای‌نگهدارها</summary>
            <div className="mt-2 grid gap-1 sm:grid-cols-2">
              {ph.map((p) => (
                <span key={p.key}>
                  <code className="rounded bg-gray-100 px-1 dark:bg-white/10">{p.key}</code> {p.desc}
                </span>
              ))}
            </div>
          </details>
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </Sheet>
  );
}
