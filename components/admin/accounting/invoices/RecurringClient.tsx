"use client";

/**
 * فاکتور مکرر — webhesab-parity.md بخش ۳۵.
 * هر ردیف: قالب، طرف حساب‌ها، «هر چند وقت»، موعد بعدی و موعدرسیده‌ها؛ «صدور موعدرسیده‌ها» همه را با هم صادر می‌کند.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Pause, Pencil, Play, Plus, Repeat, SkipForward, Trash2 } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount, toLatinDigits } from "@/lib/accounting/money";
import { INVOICE_TYPE_LABELS, type InvoiceTypeKey } from "@/lib/accounting/invoices/calc";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import PartyPicker, { type PartyOption } from "../PartyPicker";
import { api, Badge, btn, Card, Empty, ErrorText, Field, inputCls, Money, PageHeader, Segmented, Sheet } from "../ui";

interface Row {
  id: string;
  title: string;
  everyN: number;
  unit: "DAY" | "MONTH";
  startDate: string;
  endDate: string | null;
  nextDate: string | null;
  lastDate: string | null;
  dueDays: number | null;
  issue: boolean;
  auto: boolean;
  isActive: boolean;
  lastRunAt: string | null;
  lastError: string | null;
  template: { id: string; name: string; type: InvoiceTypeKey; total: string };
  parties: { partyId: string; factor: number; party: PartyOption }[];
  schedule: string;
  upcoming: string[];
  due: boolean;
  dueCount: number;
  invoiceCount: number;
  perRun: string;
}
interface Tpl {
  id: string;
  name: string;
  type: InvoiceTypeKey;
  total: string;
  lineCount: number;
}
interface Data {
  items: Row[];
  templates: Tpl[];
  canWrite: InvoiceTypeKey[];
}
interface Form {
  id: string | null;
  title: string;
  templateId: string;
  unit: "DAY" | "MONTH";
  everyN: string;
  startDate: string;
  endDate: string;
  dueDays: string;
  issue: boolean;
  auto: boolean;
  parties: { party: PartyOption; factor: string }[];
}

const digits = (v: string) => toLatinDigits(v).replace(/\D/g, "");

export default function RecurringClient() {
  const router = useRouter();
  const sp = useSearchParams();
  const openId = sp.get("open");
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Data>("/api/admin/accounting/invoices/recurring")
      .then((x) => {
        setD(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (!openId || !d) return;
    document.getElementById(`rec-${openId}`)?.scrollIntoView({ block: "center" });
  }, [openId, d]);

  const dueTotal = useMemo(() => (d?.items ?? []).filter((r) => r.due && d?.canWrite.includes(r.template.type)), [d]);
  const usable = (d?.templates ?? []).filter((t) => d?.canWrite.includes(t.type) && (t.type === "SALES" || t.type === "PURCHASE"));

  function blank(): Form {
    const t = usable[0];
    return { id: null, title: "", templateId: t?.id ?? "", unit: "MONTH", everyN: "1", startDate: new Date().toISOString().slice(0, 10), endDate: "", dueDays: "", issue: true, auto: false, parties: [] };
  }
  function edit(r: Row): Form {
    return {
      id: r.id,
      title: r.title,
      templateId: r.template.id,
      unit: r.unit,
      everyN: String(r.everyN),
      startDate: r.startDate.slice(0, 10),
      endDate: r.endDate?.slice(0, 10) ?? "",
      dueDays: r.dueDays === null ? "" : String(r.dueDays),
      issue: r.issue,
      auto: r.auto,
      parties: r.parties.map((p) => ({ party: p.party, factor: String(p.factor) })),
    };
  }

  async function save() {
    if (!form) return;
    setFormErr(null);
    setBusy("form");
    try {
      const json = {
        title: form.title,
        templateId: form.templateId,
        unit: form.unit,
        everyN: form.everyN,
        startDate: form.startDate,
        endDate: form.endDate || null,
        dueDays: form.dueDays === "" ? null : form.dueDays,
        issue: form.issue,
        auto: form.auto,
        parties: form.parties.map((p) => ({ partyId: p.party.id, factor: p.factor || "1" })),
      };
      if (form.id) await api(`/api/admin/accounting/invoices/recurring/${form.id}`, { method: "PUT", json });
      else await api("/api/admin/accounting/invoices/recurring", { method: "POST", json });
      setForm(null);
      load();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "ذخیره نشد");
    } finally {
      setBusy(null);
    }
  }

  async function act(r: Row, action: "run" | "skip" | "pause" | "resume") {
    if (action === "skip" && !window.confirm(`موعد ${r.nextDate ? formatJalali(new Date(r.nextDate)) : ""} بی صدور فاکتور رد شود؟`)) return;
    setBusy(r.id);
    setError(null);
    setNotice(null);
    try {
      const out = await api<{ batchId?: string | null; invoices?: unknown[]; more?: boolean }>(`/api/admin/accounting/invoices/recurring/${r.id}`, { method: "POST", json: { action } });
      if (action === "run") {
        if (out.batchId) {
          router.push(`${r.template.type === "PURCHASE" ? "/admin/accounting/purchases" : "/admin/accounting/sales"}?batch=${out.batchId}`);
          return;
        }
        setNotice("موعد تازه‌ای نبود؛ فاکتورهای این دوره قبلاً ساخته شده‌اند.");
      }
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
      load();
    } finally {
      setBusy(null);
    }
  }

  async function runDue() {
    setBusy("all");
    setError(null);
    setNotice(null);
    try {
      const out = await api<{ total: number; results: { title: string; count: number; error?: string }[] }>("/api/admin/accounting/invoices/recurring", { method: "POST", json: { action: "runDue" } });
      const bad = out.results.filter((r) => r.error);
      setNotice(`${faNum(out.total)} فاکتور ساخته شد${bad.length ? ` — ${faNum(bad.length)} مورد خطا داشت (روی ردیفش نوشته شده)` : ""}.`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(null);
    }
  }

  async function remove(r: Row) {
    if (!window.confirm(`«${r.title}» حذف شود؟ فاکتورهایی که تا حالا ساخته شده‌اند می‌مانند.`)) return;
    try {
      await api(`/api/admin/accounting/invoices/recurring/${r.id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "حذف نشد");
    }
  }

  const tplOf = (id: string) => d?.templates.find((t) => t.id === id);
  const formTpl = form ? tplOf(form.templateId) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="فاکتور مکرر"
        help="accountingRecurring"
        back={{ href: "/admin/accounting/sales", label: "فروش" }}
        desc="اجاره، اشتراک ماهانه یا قرارداد خدمت: یک بار قالب و مشتری‌ها را بدهید؛ هر ماه (یا هر چند روز) فاکتورش با یک کلیک یا خودکار ساخته می‌شود."
        actions={
          <>
            <Link href="/admin/accounting/invoices/templates" className={btn.soft}>
              قالب‌های فاکتور
            </Link>
            {!!d?.canWrite.length && (
              <button onClick={() => (usable.length ? setForm(blank()) : setError("اول یک قالب فروش یا خرید بسازید: فاکتور را وارد کنید و «ذخیره به‌عنوان قالب» را بزنید."))} className={btn.primary}>
                <Plus className="h-4 w-4" aria-hidden />
                فاکتور مکرر تازه
              </button>
            )}
          </>
        }
      />
      <ErrorText>{error}</ErrorText>
      {notice && <p className="text-xs rounded-xl bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-3 py-2">{notice}</p>}

      {dueTotal.length > 0 && (
        <Card className="p-4 flex flex-wrap items-center gap-3 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/20">
          <p className="flex-1 min-w-[12rem] text-sm font-bold text-amber-800 dark:text-amber-300">
            {faNum(dueTotal.length)} فاکتور مکرر موعدش رسیده ({faNum(dueTotal.reduce((s, r) => s + r.dueCount * r.parties.length, 0))} فاکتور)
          </p>
          <button onClick={runDue} disabled={!!busy} className={btn.primary}>
            {busy === "all" ? "در حال صدور…" : "صدور موعدرسیده‌ها"}
          </button>
        </Card>
      )}

      {!d ? (
        !error && <p className="text-xs text-gray-400">در حال بارگذاری…</p>
      ) : !d.items.length ? (
        <Card className="p-6">
          <Empty
            title="هنوز فاکتور مکرری نیست"
            desc="۱. یک فاکتور نمونه (مثلاً اجاره‌ی یک ماه) را وارد کنید و پایین فرم «ذخیره به‌عنوان قالب» را بزنید. ۲. اینجا «فاکتور مکرر تازه» را بزنید، قالب و مشتری‌ها و «هر ماه» را انتخاب کنید."
          />
        </Card>
      ) : (
        <div className="grid gap-3">
          {d.items.map((r) => {
            const write = d.canWrite.includes(r.template.type);
            const listHref = `${r.template.type === "PURCHASE" ? "/admin/accounting/purchases" : "/admin/accounting/sales"}?recur=${r.id}`;
            return (
              <Card key={r.id} className={`p-4 space-y-3 ${openId === r.id ? "ring-2 ring-blue-400" : ""} ${!r.isActive ? "opacity-70" : ""}`}>
                <div id={`rec-${r.id}`} className="flex flex-wrap items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 flex items-center justify-center shrink-0">
                    <Repeat className="h-5 w-5" aria-hidden />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-black">{r.title}</p>
                      <Badge tone={r.template.type === "PURCHASE" ? "amber" : "green"}>{INVOICE_TYPE_LABELS[r.template.type]}</Badge>
                      {!r.isActive ? <Badge>متوقف</Badge> : r.due ? <Badge tone="red">موعد رسیده{r.dueCount > 1 ? ` (${faNum(r.dueCount)} دوره)` : ""}</Badge> : null}
                      {r.auto && r.isActive && <Badge tone="blue">خودکار</Badge>}
                      {!r.issue && <Badge>پیش‌نویس</Badge>}
                    </div>
                    <p className="text-xs text-gray-500 mt-1 leading-6">
                      {r.schedule} · قالب{" "}
                      <Link href={`/admin/accounting/invoices/new?type=${r.template.type}&template=${r.template.id}`} className="text-blue-600 font-bold">
                        «{r.template.name}»
                      </Link>{" "}
                      · {r.parties.length === 1 ? r.parties[0].party.name : `${faNum(r.parties.length)} ${r.template.type === "PURCHASE" ? "فروشنده" : "مشتری"}`}
                      {r.endDate && ` · تا ${formatJalali(new Date(r.endDate))}`}
                    </p>
                  </div>
                  <div className="text-left">
                    <p className="text-[11px] text-gray-400">هر دوره</p>
                    <Money value={r.perRun} />
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-3 text-xs">
                  <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2">
                    <p className="text-gray-400">موعد بعدی</p>
                    <p className="font-bold mt-0.5">{r.nextDate ? formatJalali(new Date(r.nextDate)) : "تمام شد"}</p>
                    {r.upcoming.length > 1 && <p className="text-[11px] text-gray-400 mt-0.5">بعد: {r.upcoming.slice(1).map((x) => formatJalali(new Date(x))).join("، ")}</p>}
                  </div>
                  <Link href={listHref} className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2 hover:bg-gray-100 dark:hover:bg-white/10">
                    <p className="text-gray-400">فاکتورهای ساخته‌شده</p>
                    <p className="font-bold mt-0.5 text-blue-600">{faNum(r.invoiceCount)} فاکتور ←</p>
                    {r.lastDate && <p className="text-[11px] text-gray-400 mt-0.5">آخرین دوره {formatJalali(new Date(r.lastDate))}</p>}
                  </Link>
                  <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2">
                    <p className="text-gray-400">{r.template.type === "PURCHASE" ? "فروشندگان" : "مشتری‌ها"}</p>
                    <p className="font-bold mt-0.5 truncate">
                      {r.parties.slice(0, 3).map((p) => `${p.party.name}${p.factor > 1 ? ` ×${faNum(p.factor)}` : ""}`).join("، ")}
                      {r.parties.length > 3 && ` و ${faNum(r.parties.length - 3)} نفر دیگر`}
                    </p>
                  </div>
                </div>

                {r.lastError && (
                  <p className="flex items-start gap-1.5 text-xs rounded-xl bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 px-3 py-2 leading-6">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
                    آخرین صدور انجام نشد: {r.lastError}
                  </p>
                )}

                {write && (
                  <div className="flex flex-wrap gap-2">
                    {r.isActive && r.due && (
                      <button onClick={() => act(r, "run")} disabled={!!busy} className={btn.primary}>
                        {busy === r.id ? "در حال صدور…" : r.dueCount > 1 ? `صدور ${faNum(r.dueCount)} دوره` : "صدور این دوره"}
                      </button>
                    )}
                    {r.isActive && r.nextDate && (
                      <button onClick={() => act(r, "skip")} disabled={!!busy} className={btn.small} title="این موعد بی فاکتور رد شود">
                        <SkipForward className="h-3.5 w-3.5" aria-hidden />
                        رد کردن این موعد
                      </button>
                    )}
                    <button onClick={() => act(r, r.isActive ? "pause" : "resume")} disabled={!!busy} className={btn.small}>
                      {r.isActive ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
                      {r.isActive ? "توقف" : "ادامه"}
                    </button>
                    <button onClick={() => setForm(edit(r))} className={btn.small}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      ویرایش
                    </button>
                    <button onClick={() => remove(r)} className={`${btn.small} !text-red-600`}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      حذف
                    </button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Sheet
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? "ویرایش فاکتور مکرر" : "فاکتور مکرر تازه"}
        help="accountingRecurring"
        wide
        footer={
          <div className="flex gap-2">
            <button onClick={save} disabled={busy === "form"} className={`${btn.primary} flex-1`}>
              {busy === "form" ? "در حال ذخیره…" : "ذخیره"}
            </button>
            <button onClick={() => setForm(null)} className={btn.soft}>
              انصراف
            </button>
          </div>
        }
      >
        {form && (
          <div className="space-y-4">
            <Field label="عنوان" hint="روی هر فاکتور در توضیح می‌نشیند، با تاریخ دوره">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="مثلاً «اجاره‌ی غرفه‌ی ۱۲»" className={inputCls} />
            </Field>
            <Field
              label="قالب فاکتور"
              hint={
                formTpl ? (
                  <>
                    {faNum(formTpl.lineCount)} ردیف · {formatAmount(formTpl.total)} تومان برای ضریب ۱ ·{" "}
                    <Link href={`/admin/accounting/invoices/new?type=${formTpl.type}&template=${formTpl.id}`} className="text-blue-600">
                      دیدن اقلام
                    </Link>
                  </>
                ) : undefined
              }
            >
              <select value={form.templateId} onChange={(e) => setForm({ ...form, templateId: e.target.value })} className={inputCls}>
                {usable.map((t) => (
                  <option key={t.id} value={t.id}>
                    {INVOICE_TYPE_LABELS[t.type]} — {t.name}
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="هر چند وقت">
                <div className="flex gap-2">
                  <input value={faNum(form.everyN)} onChange={(e) => setForm({ ...form, everyN: digits(e.target.value) })} inputMode="numeric" className={`${inputCls} !w-20 text-center`} />
                  <div className="flex-1">
                    <Segmented
                      value={form.unit}
                      onChange={(unit) => setForm({ ...form, unit })}
                      options={[
                        { value: "MONTH", label: "ماه" },
                        { value: "DAY", label: "روز" },
                      ]}
                    />
                  </div>
                </div>
              </Field>
              <Field label="مهلت پرداخت (روز، اختیاری)" hint="سررسید = تاریخ فاکتور + این تعداد روز">
                <input value={faNum(form.dueDays)} onChange={(e) => setForm({ ...form, dueDays: digits(e.target.value) })} inputMode="numeric" placeholder="مثلاً ۵" className={inputCls} />
              </Field>
              <Field label="تاریخ نخستین فاکتور" hint={form.unit === "MONTH" ? "روز ماهِ همین تاریخ روز صدور ماه‌های بعد است" : undefined}>
                <JalaliDatePicker value={form.startDate} onChange={(v) => setForm({ ...form, startDate: v })} clearable={false} />
              </Field>
              <Field label="تا تاریخ (اختیاری)" hint="خالی = تا وقتی متوقفش کنید">
                <JalaliDatePicker value={form.endDate} onChange={(v) => setForm({ ...form, endDate: v })} />
              </Field>
            </div>

            <Field label={formTpl?.type === "PURCHASE" ? "فروشندگان" : "مشتری‌ها"} hint="برای هر شخص یک فاکتور جدا؛ ضریب = تعداد اقلام قالب × این عدد">
              <div className="space-y-2">
                <PartyPicker
                  value={null}
                  onChange={(p) => p && setForm((f) => (f && !f.parties.some((x) => x.party.id === p.id) ? { ...f, parties: [...f.parties, { party: p, factor: "1" }] } : f))}
                  role={formTpl?.type === "PURCHASE" ? "supplier" : "customer"}
                />
                {form.parties.map((p) => (
                  <div key={p.party.id} className="flex items-center gap-2 rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2">
                    <span className="flex-1 min-w-0 text-sm font-bold truncate">{p.party.name}</span>
                    <label className="flex items-center gap-1 text-[11px] text-gray-500">
                      ضریب
                      <input
                        value={faNum(p.factor)}
                        onChange={(e) => setForm({ ...form, parties: form.parties.map((x) => (x.party.id === p.party.id ? { ...x, factor: digits(e.target.value) } : x)) })}
                        inputMode="numeric"
                        className={`${inputCls} !w-14 !py-1 text-center`}
                      />
                    </label>
                    <button type="button" onClick={() => setForm({ ...form, parties: form.parties.filter((x) => x.party.id !== p.party.id) })} className="text-gray-400 hover:text-red-600 px-1" aria-label="حذف">
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </Field>

            <div className="space-y-2">
              <Segmented
                value={form.issue ? "issue" : "draft"}
                onChange={(v) => setForm({ ...form, issue: v === "issue" })}
                options={[
                  { value: "issue", label: "صادر شود (با شماره و سند)" },
                  { value: "draft", label: "پیش‌نویس برای بازبینی" },
                ]}
              />
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={form.auto} onChange={(e) => setForm({ ...form, auto: e.target.checked })} className="mt-1" />
                <span>
                  خودکار ساخته شود
                  <span className="block text-[11px] text-gray-500 leading-5">
                    روز موعد، بی‌آنکه کسی دکمه بزند. خاموش = موعدرسیده‌ها اینجا و در خانه‌ی حسابداری دیده می‌شوند و با «صدور موعدرسیده‌ها» ساخته می‌شوند.
                  </span>
                </span>
              </label>
            </div>
            <ErrorText>{formErr}</ErrorText>
          </div>
        )}
      </Sheet>
    </div>
  );
}
