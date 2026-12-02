"use client";

/**
 * تنظیمات ثبت هوشمند در «تنظیمات حسابداری ← عمومی» — docs/plans/smart-entry.md تصمیم ۳.
 * همیشه دست‌کم یک تأیید انسانی؛ اینجا فقط تعیین می‌شود تأیید حسابدار کافی است یا مدیر هم لازم است.
 */

import { useEffect, useState } from "react";
import { SMART_APPROVAL_LABELS, type SmartApproval, type SmartSettings } from "@/lib/accounting/smart/settings";
import AmountInput from "../AmountInput";
import { api, btn, Card, ErrorText, Field, inputCls, SectionTitle } from "../ui";

interface Data {
  settings: SmartSettings;
  models: { value: string; label: string }[];
  aiKey: boolean;
}

export default function SmartSettingsCard({ readOnly }: { readOnly: boolean }) {
  const [d, setD] = useState<Data | null>(null);
  const [s, setS] = useState<SmartSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Data>("/api/admin/accounting/smart/settings")
      .then((x) => {
        setD(x);
        setS(x.settings);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function save() {
    if (!s) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const r = await api<{ settings: SmartSettings }>("/api/admin/accounting/smart/settings", { method: "PATCH", json: s });
      setS(r.settings);
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 space-y-4 md:col-span-2">
      <div id="smart-entry" className="scroll-mt-20" />
      <SectionTitle title="ثبت هوشمند" help="accountingSmart" />
      <p className="text-xs text-gray-500 leading-6">
        فاکتوری که با عکس یا فایل آپلود می‌شود همیشه دست‌کم یک تأیید انسانی می‌خواهد. اینجا تعیین می‌کنید تأیید حسابدار (کسی که پیش‌نویس را بازبینی می‌کند) کافی است یا مدیر (مجوز «تأیید نفر دوم») هم باید تأیید کند. کسی که خودش مجوز تأیید نفر دوم دارد با تأیید خودش ثبت می‌کند.
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      {s && d && (
        <>
          <div className="space-y-2">
            {(Object.keys(SMART_APPROVAL_LABELS) as SmartApproval[]).map((k) => (
              <label key={k} className="flex items-start gap-2 text-sm">
                <input type="radio" name="smart-approval" className="mt-1" checked={s.approval === k} disabled={readOnly} onChange={() => setS({ ...s, approval: k })} />
                <span>{SMART_APPROVAL_LABELS[k]}</span>
              </label>
            ))}
          </div>
          {s.approval === "THRESHOLD" && (
            <Field label="سقف مبلغ (تومان)" hint="فاکتورِ تا این مبلغ با تأیید حسابدار ثبت می‌شود؛ بالاتر منتظر تأیید مدیر می‌ماند.">
              <AmountInput value={s.threshold === "0" ? "" : s.threshold} onChange={(v) => setS({ ...s, threshold: v || "0" })} disabled={readOnly} className="max-w-xs" />
            </Field>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={s.aiEnabled} disabled={readOnly} onChange={(e) => setS({ ...s, aiEnabled: e.target.checked })} />
            <span>
              خواندن خودکار مدرک با هوش مصنوعی
              <span className="block text-[11px] text-gray-400 leading-5">
                عکس مدرک برای خواندن به سرویس هوش مصنوعی (GapGPT، همان کلید «تنظیمات هوش مصنوعی») فرستاده می‌شود. خاموش = پیش‌نویس خالی و پر کردن دستی کنار عکس.
                {!d.aiKey && <b className="text-amber-600"> کلید هوش مصنوعی هنوز تنظیم نشده است.</b>}
              </span>
            </span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="مدل خواندن مدرک" hint="مدل‌های دقیق‌تر رقم‌های ریز فاکتور را بهتر می‌خوانند و گران‌ترند.">
              <select className={inputCls} value={s.model} disabled={readOnly || !s.aiEnabled} onChange={(e) => setS({ ...s, model: e.target.value })}>
                {d.models.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                {!d.models.some((m) => m.value === s.model) && <option value={s.model}>{s.model}</option>}
              </select>
            </Field>
            <Field label="هشدار تغییر قیمت (درصد)" hint="فی کالایی که این‌قدر با آخرین خریدش فرق دارد زرد می‌شود.">
              <input
                className={`${inputCls} !w-32 text-left`}
                dir="ltr"
                inputMode="numeric"
                value={String(s.priceAlertPct)}
                disabled={readOnly}
                onChange={(e) => setS({ ...s, priceAlertPct: Number(e.target.value.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/\D/g, "")) || 0 })}
              />
            </Field>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-3">
              <button className={btn.primary} disabled={busy} onClick={save}>ذخیره</button>
              {saved && <span className="text-xs text-emerald-600 font-bold">ذخیره شد</span>}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
