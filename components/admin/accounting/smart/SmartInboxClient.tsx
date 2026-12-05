"use client";

/**
 * ثبت هوشمند — صندوق مدرک‌ها (docs/plans/smart-entry.md فاز ۱).
 * آپلود (کشیدن و رها کردن، دوربین گوشی) + صف مدرک‌ها با وضعیت. هر مدرک بعد از خواندن در صفحه‌ی بازبینی باز می‌شود.
 */

import { LOW_RES_TIP } from "@/lib/accounting/smart/cross";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ExternalLink, FileUp, Loader2, Settings2, Sparkles } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum } from "@/lib/accounting/money";
import { READY_KINDS, SMART_KIND_LABELS, SMART_STATUS_LABELS, type SmartKind, type SmartStatus } from "@/lib/accounting/smart/draft";
import { SMART_APPROVAL_LABELS, type SmartApproval } from "@/lib/accounting/smart/settings";
import { api, Badge, btn, Card, Chips, Empty, ErrorText, inputCls, Money, PageHeader } from "../ui";
import { isImage, isPdf, isSheet, prepareImage, preparePdf } from "./prepare";

interface Row {
  id: string;
  number: number;
  kind: SmartKind | null;
  kindHint: SmartKind | null;
  status: SmartStatus;
  title: string;
  docRef: string | null;
  docDate: string | null;
  total: string | null;
  partyName: string | null;
  error: string | null;
  createdByName: string;
  createdAt: string;
  submittedByName: string | null;
  resultType: string | null;
  resultId: string | null;
  resultHref: string | null;
  resultLabel: string | null;
  thumb: string | null;
  source: string;
  senderName: string | null;
  senderPhone: string | null;
  needsPages: boolean;
  pdf: { url: string; name: string } | null;
}
interface Data {
  items: Row[];
  counts: Record<string, number>;
  settings: { approval: SmartApproval; threshold: string; aiEnabled: boolean; model: string; botEnabled: boolean };
  can: { upload: boolean; approve: boolean; settings: boolean; purchase: boolean };
}

type Filter = "OPEN" | "AWAITING" | "POSTED" | "DISCARDED" | "ALL" | "BOT";

export const STATUS_TONE: Record<SmartStatus, "gray" | "blue" | "amber" | "red" | "green"> = {
  QUEUED: "gray",
  READING: "blue",
  READY: "amber",
  FAILED: "red",
  AWAITING: "blue",
  POSTED: "green",
  DISCARDED: "gray",
};

interface Job {
  key: string;
  label: string;
  state: "prep" | "send" | "done" | "error";
  msg?: string;
  /** مدرک ساخته‌شده — پیوند مستقیم کنار پیام */
  id?: string;
  /** عکس کم‌وضوح رسید */
  warn?: string;
}

export default function SmartInboxClient() {
  const [filter, setFilter] = useState<Filter>("OPEN");
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<SmartKind | "">("");
  const [note, setNote] = useState("");
  const [together, setTogether] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setD(await api<Data>(filter === "BOT" ? "/api/admin/accounting/smart?status=ALL&source=BALE" : `/api/admin/accounting/smart?status=${filter}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  // تا وقتی مدرکی در صف یا در حال خواندن است، هر چند ثانیه تازه کن
  const busy = !!d?.items.some((r) => r.status === "QUEUED" || r.status === "READING") || filter === "BOT";
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [busy, load]);

  // PDF رسیده از ربات: سرور رسم PDF ندارد، پس همین مرورگر صفحه‌ها را عکس می‌کند و می‌فرستد (هر مدرک یک بار)
  const preparing = useRef(new Set<string>());
  useEffect(() => {
    if (!d?.can.upload) return;
    for (const r of d.items) {
      if (!r.needsPages || !r.pdf || preparing.current.has(r.id)) continue;
      preparing.current.add(r.id);
      void (async () => {
        try {
          const res = await fetch(r.pdf!.url);
          if (!res.ok) throw new Error();
          const file = new File([await res.blob()], r.pdf!.name, { type: "application/pdf" });
          const p = await preparePdf(file);
          const form = new FormData();
          p.pages.forEach((b, i) => form.append("page", b, `p${i + 1}.jpg`));
          if (p.text) form.append("text", p.text);
          await fetch(`/api/admin/accounting/smart/${r.id}/pages`, { method: "POST", body: form });
          void load();
        } catch {
          // دفعه‌ی بعد که صف باز شود دوباره
          preparing.current.delete(r.id);
        }
      })();
    }
  }, [d, load]);

  const setJob = (key: string, patch: Partial<Job>) => setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...patch } : j)));

  async function sendGroup(files: File[], key: string) {
    try {
      const form = new FormData();
      const texts: string[] = [];
      for (const f of files) {
        form.append("file", f);
        // همه‌ی صفحه‌ها به ترتیب از مرورگر: PDF ← عکس هر صفحه، عکس ← کوچک‌شده
        if (isPdf(f)) {
          const p = await preparePdf(f);
          p.pages.forEach((b) => form.append("page", b, `p${form.getAll("page").length + 1}.jpg`));
          if (p.text) texts.push(p.text);
        } else if (isImage(f)) {
          form.append("page", await prepareImage(f), `p${form.getAll("page").length + 1}.jpg`);
        }
      }
      if (texts.length) form.append("text", texts.join("\n\n"));
      if (kind) form.append("kind", kind);
      if (note.trim()) form.append("note", note.trim());
      setJob(key, { state: "send" });
      const r = await fetch("/api/admin/accounting/smart", { method: "POST", body: form });
      const j = (await r.json().catch(() => ({}))) as { error?: string; number?: number; id?: string; lowRes?: boolean };
      if (!r.ok) throw new Error(j.error ?? "آپلود نشد");
      setJob(key, { state: "done", msg: `مدرک ${faNum(j.number ?? 0)} در صف خواندن`, id: j.id, warn: j.lowRes ? `عکس کم‌وضوح است و ممکن است رقم‌ها اشتباه خوانده شوند؛ ${LOW_RES_TIP}.` : undefined });
    } catch (e) {
      setJob(key, { state: "error", msg: (e as Error).message || "آماده نشد" });
    }
  }

  async function upload(list: FileList | File[] | null) {
    const files = [...(list ?? [])].filter((f) => isImage(f) || isPdf(f) || isSheet(f));
    if (!files.length) {
      setError("فقط عکس، PDF یا اکسل (xlsx/csv) پذیرفته می‌شود");
      return;
    }
    setError(null);
    const groups = together ? [files] : files.map((f) => [f]);
    const stamp = Date.now();
    const fresh: Job[] = groups.map((g, i) => ({ key: `${stamp}-${i}`, label: g.map((f) => f.name).join("، "), state: "prep" }));
    setJobs((js) => [...fresh, ...js].slice(0, 20));
    // پشت سر هم — PDF بزرگ در گوشی حافظه می‌خواهد
    for (const [i, g] of groups.entries()) await sendGroup(g, fresh[i].key);
    setNote("");
    if (filter !== "OPEN") setFilter("OPEN");
    else void load();
  }

  const c = d?.counts ?? {};
  const open = (c.QUEUED ?? 0) + (c.READING ?? 0) + (c.READY ?? 0) + (c.FAILED ?? 0);

  return (
    <div>
      <PageHeader
        title="ثبت هوشمند"
        help="accountingSmart"
        desc="عکس یا فایل فاکتور خرید، رسید، چک، قبض، لیست سازمان یا صورت‌حساب بانک را بدهید؛ سیستم نوعش را تشخیص می‌دهد، می‌خواند و پیش‌نویس می‌سازد. شما بازبینی و تأیید می‌کنید."
        actions={
          d?.can.settings ? (
            <Link href="/admin/accounting/settings?tab=general#smart-entry" className={btn.soft}>
              <Settings2 className="w-4 h-4" /> تنظیمات
            </Link>
          ) : null
        }
      />

      {d?.can.upload && (
        <Card className="p-4 mb-5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              void upload(e.dataTransfer.files);
            }}
            className={`rounded-2xl border-2 border-dashed p-6 text-center transition ${drag ? "border-blue-400 bg-blue-50 dark:bg-blue-500/10" : "border-gray-200 dark:border-white/10"}`}
          >
            <Sparkles className="w-8 h-8 mx-auto text-blue-500 mb-2" />
            <p className="text-sm font-bold text-gray-800 dark:text-gray-100">فاکتور، رسید یا فایل را اینجا رها کنید</p>
            <p className="text-xs text-gray-500 mt-1">عکس، PDF یا اکسل — چند فایل با هم هم می‌شود</p>
            <div className="flex flex-wrap justify-center gap-2 mt-4">
              <button type="button" className={btn.primary} onClick={() => fileInput.current?.click()}>
                <FileUp className="w-4 h-4" /> انتخاب فایل
              </button>
              <button type="button" className={btn.soft} onClick={() => cameraInput.current?.click()}>
                <Camera className="w-4 h-4" /> عکس با دوربین
              </button>
            </div>
            <input ref={fileInput} type="file" multiple hidden accept="image/*,.pdf,application/pdf,.xlsx,.csv" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
            <input ref={cameraInput} type="file" hidden accept="image/*" capture="environment" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
          </div>
          <div className="grid sm:grid-cols-3 gap-3 mt-4">
            <label className="block">
              <span className="text-xs font-bold text-gray-500">نوع مدرک</span>
              <select className={`${inputCls} mt-1`} value={kind} onChange={(e) => setKind(e.target.value as SmartKind | "")}>
                <option value="">خودت تشخیص بده</option>
                {(Object.keys(SMART_KIND_LABELS) as SmartKind[])
                  .filter((k) => k !== "OTHER")
                  .map((k) => (
                    <option key={k} value={k}>
                      {SMART_KIND_LABELS[k]}
                      {READY_KINDS.includes(k) ? "" : " (ثبت در مرحله‌ی بعد)"}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs font-bold text-gray-500">یادداشت برای خواندن (اختیاری)</span>
              <input className={`${inputCls} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلاً: کالاهای سفارش آبان از کرال" maxLength={300} />
            </label>
          </div>
          <label className="flex items-center gap-2 mt-3 text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer">
            <input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} className="w-4 h-4 accent-blue-600" />
            همه‌ی فایل‌های این بار یک مدرک‌اند (مثلاً چند عکس از صفحه‌های یک فاکتور)
          </label>
          {d && (
            <p className="text-[11px] text-gray-400 mt-3 leading-5">
              {d.settings.aiEnabled ? "خواندن خودکار روشن است." : "خواندن خودکار خاموش است؛ پیش‌نویس را دستی پر می‌کنید."} تأیید:{" "}
              {SMART_APPROVAL_LABELS[d.settings.approval]}
              {d.settings.approval === "THRESHOLD" && <> (سقف <Money value={d.settings.threshold} />)</>}
            </p>
          )}
          {!!jobs.length && (
            <ul className="mt-3 space-y-1.5">
              {jobs.map((j) => (
                <li key={j.key} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  {(j.state === "prep" || j.state === "send") && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />}
                  <span className="truncate text-gray-700 dark:text-gray-200">{j.label}</span>
                  <span className={`shrink-0 ${j.state === "error" ? "text-red-600" : j.state === "done" ? "text-emerald-600" : "text-gray-400"}`}>
                    {j.state === "prep" ? "آماده‌سازی…" : j.state === "send" ? "در حال آپلود…" : j.msg}
                  </span>
                  {j.id && <Link href={`/admin/accounting/smart/${j.id}`} className="shrink-0 text-blue-600 font-bold">باز کردن ←</Link>}
                  {j.warn && <span className="basis-full text-[11px] leading-5 text-amber-700 dark:text-amber-400">⚠️ {j.warn}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {error && <ErrorText>{error}</ErrorText>}

      <Chips
        value={filter}
        onChange={setFilter}
        options={[
          { value: "OPEN", label: `در جریان${open ? ` (${faNum(open)})` : ""}` },
          { value: "AWAITING", label: `منتظر تأیید مدیر${c.AWAITING ? ` (${faNum(c.AWAITING)})` : ""}` },
          { value: "POSTED", label: "ثبت‌شده" },
          { value: "DISCARDED", label: "کنار گذاشته" },
          { value: "ALL", label: "همه" },
          ...(d?.settings.botEnabled || c.BOT ? [{ value: "BOT" as const, label: `از ربات بله${c.BOT ? ` (${faNum(c.BOT)})` : ""}` }] : []),
        ]}
      />

      <div className="mt-3 space-y-2">
        {d && !d.items.length && <Empty title="مدرکی نیست" desc={filter === "OPEN" ? "فاکتور یا رسید تازه را بالا آپلود کنید." : undefined} />}
        {d?.items.map((r) => (
          <Card key={r.id} className="p-3 flex items-center gap-3 hover:border-[var(--adm-border-strong)] transition relative">
            <Link href={`/admin/accounting/smart/${r.id}`} className="absolute inset-0 z-0 rounded-[inherit]" aria-label={`مدرک ${faNum(r.number)}`} />
              <div className="w-14 h-14 shrink-0 rounded-xl overflow-hidden bg-gray-100 dark:bg-white/5 flex items-center justify-center">
                {r.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.thumb} alt="" className="w-full h-full object-cover object-top" loading="lazy" />
                ) : (
                  <FileUp className="w-5 h-5 text-gray-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-black text-gray-400">#{faNum(r.number)}</span>
                  <span className="text-sm font-bold text-gray-900 dark:text-white truncate">{r.partyName ?? r.title}</span>
                  <Badge tone={STATUS_TONE[r.status]}>
                    {r.status === "READING" && <Loader2 className="inline w-3 h-3 animate-spin ml-1" />}
                    {SMART_STATUS_LABELS[r.status]}
                  </Badge>
                  {(r.kind ?? r.kindHint) && <Badge>{SMART_KIND_LABELS[(r.kind ?? r.kindHint)!]}</Badge>}
                  {r.source === "BALE" && <Badge tone="blue">ربات بله{r.senderName || r.senderPhone ? `: ${r.senderName ?? r.senderPhone}` : ""}</Badge>}
                  {r.needsPages && <Badge tone="gray"><Loader2 className="inline w-3 h-3 animate-spin ml-1" />آماده‌سازی PDF</Badge>}
                </div>
                <p className="text-[11px] text-gray-500 mt-1 truncate">
                  {r.docRef ? `شماره‌ی ${r.docRef} · ` : ""}
                  {r.docDate ? `${formatJalali(new Date(r.docDate))} · ` : ""}
                  {r.source === "BALE" ? (r.senderPhone ?? "بی شماره") : r.createdByName} · {formatJalali(new Date(r.createdAt))}
                  {r.status === "FAILED" && r.error ? ` · ${r.error}` : ""}
                </p>
              </div>
              {r.total && <Money value={r.total} className="text-sm shrink-0" />}
              {r.resultHref && (
                <Link href={r.resultHref} className={`${btn.small} relative z-10 shrink-0`} title="سند ثبت‌شده">
                  <ExternalLink className="w-3.5 h-3.5" /> {r.resultLabel ?? "سند"}
                </Link>
              )}
          </Card>
        ))}
      </div>
    </div>
  );
}
