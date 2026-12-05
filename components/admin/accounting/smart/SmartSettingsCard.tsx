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
  bot: { configured: boolean; username: string | null; link: string | null; webhookOk: boolean };
}

export default function SmartSettingsCard({ readOnly }: { readOnly: boolean }) {
  const [d, setD] = useState<Data | null>(null);
  const [s, setS] = useState<SmartSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mgrLink, setMgrLink] = useState<string | null>(null);

  async function connectMe() {
    setError(null);
    try {
      const r = await api<{ ok: boolean; link?: string; error?: string }>("/api/admin/accounting/smart/bot-link", { method: "POST" });
      if (!r.ok || !r.link) throw new Error(r.error ?? "لینک ساخته نشد");
      setMgrLink(r.link);
      window.open(r.link, "_blank", "noopener");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function removeManager(userId: string) {
    if (!confirm("اتصال این مدیر به ربات قطع شود؟")) return;
    try {
      const r = await api<{ settings: SmartSettings }>("/api/admin/accounting/smart/settings", { method: "PATCH", json: { removeManager: userId } });
      setS(r.settings);
    } catch (e) {
      setError((e as Error).message);
    }
  }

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
            <input type="checkbox" className="mt-1" checked={s.receiptManager} disabled={readOnly} onChange={(e) => setS({ ...s, receiptManager: e.target.checked })} />
            <span>
              رسید واریز و چک دریافتی همیشه تأیید مدیر بخواهد (پیشنهادی)
              <span className="block text-[11px] text-gray-400 leading-5">
                رسید جعلی با همان مبلغ ممکن است. دیده شدن واریز در صورت‌حساب بانک فقط نشانه‌ی سبز کنار رسید است و هیچ رسیدی خودکار ثبت نمی‌شود.
              </span>
            </span>
          </label>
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
            <div className="sm:col-span-2 rounded-xl border border-gray-100 dark:border-white/10 p-3 space-y-2">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={s.crossCheck} disabled={readOnly || !s.aiEnabled} onChange={(e) => setS({ ...s, crossCheck: e.target.checked })} />
                <span>
                  خواندن دوگانه (پیشنهادی)
                  <span className="block text-[11px] text-gray-400 leading-5">
                    هر مدرک همزمان با یک مدل دوم هم خوانده می‌شود؛ هر جا دو مدل در رقم، کد، فروشنده، شماره یا تاریخ فرق داشتند، آن خانه زرد می‌شود و هر دو مقدار کنارش می‌آید. جایی که هر دو یکی خوانده‌اند تقریباً مطمئن است. هزینه با Gemini Flash حدود ۱۵٪ بیشتر از یک خواندن است.
                  </span>
                </span>
              </label>
              {s.crossCheck && (
                <Field label="مدل خواندن دوم" hint="بهتر است از خانواده‌ی دیگری باشد تا اشتباه‌هایش شبیه مدل اصلی نباشد.">
                  <select className={inputCls} value={s.crossModel} disabled={readOnly || !s.aiEnabled} onChange={(e) => setS({ ...s, crossModel: e.target.value })}>
                    {d.models.filter((m) => m.value !== s.model).map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    {(s.crossModel === s.model || !d.models.some((m) => m.value === s.crossModel)) && <option value={s.crossModel}>{s.crossModel === s.model ? "— مدل دیگری انتخاب کنید —" : s.crossModel}</option>}
                  </select>
                </Field>
              )}
            </div>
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
          <div className="rounded-xl border border-gray-100 dark:border-white/10 p-3 space-y-2">
            <label className="flex items-start gap-2 text-sm font-bold">
              <input type="checkbox" className="mt-1" checked={s.botEnabled} disabled={readOnly} onChange={(e) => setS({ ...s, botEnabled: e.target.checked })} />
              <span>
                دریافت مدرک از ربات بله
                <span className="block text-[11px] font-normal text-gray-400 leading-5">
                  فروشنده فاکتور و مشتری رسید واریز یا عکس چک را در ربات بله فروشگاه می‌فرستد؛ مدرک با برچسب «ربات بله» در همین صف می‌آید، نوعش تشخیص داده می‌شود و پس از بازبینی ثبت می‌شود.
                </span>
              </span>
            </label>
            {s.botEnabled && (
              <div className="pr-6 space-y-2">
                <label className="flex items-start gap-2 text-xs">
                  <input type="checkbox" className="mt-0.5" checked={s.botManager} disabled={readOnly} onChange={(e) => setS({ ...s, botManager: e.target.checked })} />
                  <span>مدرک ربات همیشه تأیید مدیر بخواهد (پیشنهادی؛ هر کسی می‌تواند به ربات عکس بفرستد)</span>
                </label>
                <label className="flex items-start gap-2 text-xs">
                  <input type="checkbox" className="mt-0.5" checked={s.botNotify} disabled={readOnly} onChange={(e) => setS({ ...s, botNotify: e.target.checked })} />
                  <span>پس از ثبت یا کنار گذاشتن، به فرستنده در ربات خبر داده شود</span>
                </label>
                <label className="flex items-center gap-2 text-xs">
                  سقف مدرک هر فرستنده در شبانه‌روز
                  <input
                    className={`${inputCls} !w-20 !py-1 text-left`}
                    dir="ltr"
                    inputMode="numeric"
                    value={String(s.botDailyLimit)}
                    disabled={readOnly}
                    onChange={(e) => setS({ ...s, botDailyLimit: Number(e.target.value.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/\D/g, "")) || 0 })}
                  />
                </label>
                <div className="rounded-lg bg-gray-50 dark:bg-white/5 p-2.5 space-y-1.5">
                  <p className="text-xs font-bold">تأیید مدیر در ربات</p>
                  <p className="text-[11px] text-gray-500 leading-5">
                    مدیری که وصل شود، هر مدرکِ منتظر تأیید (و هر مدرک رسیده از ربات) را با عکس، خلاصه، هشدارها و دکمه‌ی «تأیید و ثبت» یا «رد» در بله می‌گیرد. موارد قرمز فقط در پنل درست می‌شوند.
                  </p>
                  {s.botManagers.length ? (
                    <ul className="text-xs space-y-1">
                      {s.botManagers.map((m) => (
                        <li key={m.userId} className="flex items-center gap-2">
                          <span className="font-bold">{m.name}</span>
                          {!readOnly && <button type="button" className="text-red-600 text-[11px]" onClick={() => removeManager(m.userId)}>قطع</button>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-gray-400">هنوز مدیری وصل نشده است.</p>
                  )}
                  {d.bot.configured && (
                    <button type="button" className={btn.small} onClick={connectMe}>اتصال من به ربات برای تأیید</button>
                  )}
                  {mgrLink && <p className="text-[11px] text-gray-500">اگر بله باز نشد این لینک را در گوشی باز کنید (۲۴ ساعت اعتبار): <a href={mgrLink} className="text-blue-600 break-all" dir="ltr">{mgrLink}</a></p>}
                </div>
                {!d.bot.configured ? (
                  <p className="text-xs text-amber-700">ربات بله هنوز وصل نشده است. از «یکپارچه‌سازی ← ربات بله» توکن ربات را ثبت کنید.</p>
                ) : !d.bot.webhookOk ? (
                  <p className="text-xs text-amber-700">ربات وصل است ولی وب‌هوکش ثبت نشده؛ در «یکپارچه‌سازی ← ربات بله» دکمه‌ی «ثبت وب‌هوک» را بزنید.</p>
                ) : d.bot.link ? (
                  <p className="text-xs text-gray-600 dark:text-gray-300">
                    لینک ارسال مدرک برای فروشنده‌ها و مشتری‌ها:{" "}
                    <a href={d.bot.link} target="_blank" rel="noreferrer" className="text-blue-600 font-bold" dir="ltr">{d.bot.link}</a>
                  </p>
                ) : (
                  <p className="text-xs text-gray-500">ربات وصل است؛ نام کاربری ربات را در «یکپارچه‌سازی ← ربات بله» بنویسید تا لینک ساخته شود.</p>
                )}
              </div>
            )}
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
