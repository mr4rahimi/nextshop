"use client";

/**
 * مرتب‌سازی شماره‌ی اسناد — webhesab-parity.md بخش ۳۷.
 * پیش‌نمایش (چند سند جابه‌جا می‌شود، از چه شماره‌ای، قفل تا کجا)، تأیید و اجرا، و تاریخچه با جدول «قبلی ← تازه».
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ListOrdered } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, toLatinDigits } from "@/lib/accounting/money";
import { api, Badge, btn, Card, Empty, ErrorText, inputCls, PageHeader, Sheet, Stat } from "./ui";

interface Data {
  year: { id: string; title: string; status: string };
  years: { id: string; title: string; status: string }[];
  lockDate: string | null;
  total: number;
  fixed: number;
  movable: number;
  start: number;
  end: number;
  changed: number;
  lockedOutOfOrder: number;
  holes: number;
  outOfOrder: number;
  sample: { id: string; from: number; to: number; date: string; description: string; status: string }[];
  runs: { id: string; keptUntil: string | null; startFrom: number; changed: number; byName: string; createdAt: string }[];
  can: { run: boolean };
}

export default function RenumberClient() {
  const [yearId, setYearId] = useState("");
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<{ id: string; at: string } | null>(null);

  const load = useCallback(() => {
    api<Data>(`/api/admin/accounting/vouchers/renumber${yearId ? `?yearId=${yearId}` : ""}`)
      .then((x) => {
        setD(x);
        setError(null);
        setAgree(false);
      })
      .catch((e) => setError(e.message));
  }, [yearId]);
  useEffect(load, [load]);

  async function go() {
    if (!d) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ changed: number; start: number }>("/api/admin/accounting/vouchers/renumber", { method: "POST", json: { yearId: d.year.id } });
      setNotice(`${faNum(r.changed)} سند شماره‌ی تازه گرفت. جدول شماره‌های قبلی در «تاریخچه» پایین همین صفحه می‌ماند.`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  const closed = d?.year.status === "CLOSED";
  return (
    <div className="space-y-4">
      <PageHeader
        title="مرتب‌سازی شماره‌ی اسناد"
        help="accountingRenumber"
        back={{ href: "/admin/accounting/vouchers", label: "اسناد" }}
        desc="سندی که با تاریخ گذشته ثبت شود شماره‌ی آخر را می‌گیرد. اینجا شماره‌ی اسناد یک سال باز از نو به ترتیب تاریخ داده می‌شود تا دفتر روزنامه مرتب باشد."
        actions={
          d && d.years.length > 1 ? (
            <select value={d.year.id} onChange={(e) => setYearId(e.target.value)} className={`${inputCls} !w-auto`}>
              {d.years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.title}
                  {y.status === "CLOSED" ? " (بسته)" : ""}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />
      <ErrorText>{error}</ErrorText>
      {notice && <p className="text-xs rounded-xl bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-3 py-2">{notice}</p>}

      {!d ? (
        !error && <p className="text-xs text-gray-400">در حال بارگذاری…</p>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Stat label={`اسناد ${d.year.title}`} value={faNum(d.total)} href="/admin/accounting/vouchers" />
            <Stat label="نامرتب (تاریخ عقب‌تر از سند قبلی)" value={faNum(d.outOfOrder)} tone={d.outOfOrder ? "amber" : "green"} />
            <Stat label="شماره‌شان عوض می‌شود" value={faNum(d.changed)} tone={d.changed ? "blue" : "gray"} />
            <Stat label="دست نمی‌خورند (تا تاریخ قفل)" value={faNum(d.fixed)} sub={d.lockDate ? `قفل تا ${formatJalali(new Date(d.lockDate))}` : "تاریخ قفل ندارد"} href="/admin/accounting/settings" />
          </div>

          {closed ? (
            <Card className="p-4 text-sm text-gray-600">این سال بسته شده؛ شماره‌ی اسنادش دیگر عوض نمی‌شود.</Card>
          ) : !d.changed ? (
            <Card className="p-6">
              <Empty title="شماره‌ها مرتب است" desc="همه‌ی اسناد این سال به ترتیب تاریخ شماره خورده‌اند؛ کاری لازم نیست." />
            </Card>
          ) : (
            <Card className="p-4 space-y-3">
              <p className="text-sm leading-7">
                {faNum(d.movable)} سند {d.lockDate ? `بعد از ${formatJalali(new Date(d.lockDate))}` : "این سال"} به ترتیب تاریخ از شماره‌ی <b>{faNum(d.start)}</b> تا <b>{faNum(d.end)}</b> شماره می‌گیرند؛ {faNum(d.changed)} تا از آن‌ها
                شماره‌شان عوض می‌شود. در هر روز سند افتتاحیه اول و اختتامیه آخر است و بقیه به ترتیب زمان ثبت.
              </p>
              {d.lockDate && (d.lockedOutOfOrder > 0 || d.holes > 0) && (
                <p className="text-xs rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 px-3 py-2 leading-6">
                  {d.lockedOutOfOrder > 0 && `${faNum(d.lockedOutOfOrder)} سند داخل بازه‌ی قفل هم نامرتب است و دست نمی‌خورد. `}
                  {d.holes > 0 && `${faNum(d.holes)} شماره پیش از ${faNum(d.start)} بی‌سند می‌ماند، چون شماره‌ی تازه باید بعد از همه‌ی سندهای قفل‌شده باشد. `}
                  اگر می‌خواهید همه مرتب شوند، تاریخ قفل را در تنظیمات موقتاً عقب ببرید، مرتب کنید و دوباره بگذارید.
                </p>
              )}
              <ul className="text-xs text-gray-500 leading-6 list-disc pr-5">
                <li>مبلغ‌ها، حساب‌ها و ماندها هیچ تغییری نمی‌کنند؛ فقط شماره‌ی سند عوض می‌شود.</li>
                <li>شماره‌ی سندی که قبلاً چاپ یا جایی نوشته شده دیگر با این شماره نمی‌خواند؛ جدول «قبلی ← تازه» در تاریخچه می‌ماند و صفحه‌ی هر سند شماره‌ی قبلی‌اش را نشان می‌دهد.</li>
                <li>اگر می‌خواهید سندهای یک بازه دست نخورند، اول «تاریخ قفل» را در تنظیمات بگذارید.</li>
              </ul>
              <div className="rounded-xl border border-gray-100 dark:border-white/10 max-h-80 overflow-y-auto divide-y divide-gray-100 dark:divide-white/5">
                {d.sample.map((r) => (
                  <Link key={r.id} href={`/admin/accounting/vouchers/${r.id}`} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-white/5">
                    <span className="w-16 tabular-nums text-gray-400 line-through">{faNum(r.from)}</span>
                    <ArrowLeft className="h-3.5 w-3.5 text-gray-400 shrink-0" aria-hidden />
                    <span className="w-16 tabular-nums font-black">{faNum(r.to)}</span>
                    <span className="text-xs text-gray-500 w-24 shrink-0">{formatJalali(new Date(r.date))}</span>
                    <span className="flex-1 min-w-0 truncate text-xs">{r.description}</span>
                    {r.status === "VOID" && <Badge>باطل</Badge>}
                  </Link>
                ))}
                {d.changed > d.sample.length && <p className="text-[11px] text-gray-400 text-center py-2">و {faNum(d.changed - d.sample.length)} سند دیگر</p>}
              </div>
              {d.can.run ? (
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm flex-1 min-w-[14rem]">
                    <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                    می‌دانم شماره‌ی {faNum(d.changed)} سند عوض می‌شود
                  </label>
                  <button onClick={go} disabled={!agree || busy} className={btn.primary}>
                    <ListOrdered className="h-4 w-4" aria-hidden />
                    {busy ? "در حال مرتب‌سازی…" : "مرتب‌سازی شماره‌ها"}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-gray-500">اجرای مرتب‌سازی با کسی است که مجوز «تنظیمات حسابداری» دارد.</p>
              )}
            </Card>
          )}

          <Card className="p-4 space-y-2">
            <p className="text-sm font-black">تاریخچه</p>
            {!d.runs.length ? (
              <p className="text-xs text-gray-400">این سال هنوز مرتب‌سازی نشده.</p>
            ) : (
              d.runs.map((r) => (
                <button key={r.id} type="button" onClick={() => setRun({ id: r.id, at: r.createdAt })} className="w-full text-right flex flex-wrap items-center gap-x-3 rounded-xl px-3 py-2 bg-gray-50 dark:bg-white/5 hover:bg-gray-100 dark:hover:bg-white/10 text-xs">
                  <span className="font-bold">{formatJalali(new Date(r.createdAt))}</span>
                  <span>{r.byName}</span>
                  <span className="text-blue-600 font-bold">{faNum(r.changed)} سند ←</span>
                  <span className="text-gray-400">از شماره‌ی {faNum(r.startFrom)}{r.keptUntil ? ` · تا ${formatJalali(new Date(r.keptUntil))} دست نخورد` : ""}</span>
                </button>
              ))
            )}
          </Card>
        </>
      )}
      {run && <RunMap id={run.id} at={run.at} onClose={() => setRun(null)} />}
    </div>
  );
}

function RunMap({ id, at, onClose }: { id: string; at: string; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [d, setD] = useState<{ rows: { id: string; from: number; to: number }[]; total: number } | null>(null);
  useEffect(() => {
    const h = setTimeout(() => {
      const n = toLatinDigits(q).replace(/\D/g, "");
      api<NonNullable<typeof d>>(`/api/admin/accounting/vouchers/renumber?run=${id}${n ? `&q=${n}` : ""}`).then(setD).catch(() => setD({ rows: [], total: 0 }));
    }, q ? 250 : 0);
    return () => clearTimeout(h);
  }, [id, q]);
  return (
    <Sheet open onClose={onClose} title={`شماره‌های قبلی — ${formatJalali(new Date(at))}`} help="accountingRenumber">
      <div className="space-y-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="شماره‌ی قبلی یا تازه" inputMode="numeric" className={inputCls} />
        <div className="divide-y divide-gray-100 dark:divide-white/5">
          {d?.rows.map((r) => (
            <Link key={r.id} href={`/admin/accounting/vouchers/${r.id}`} className="flex items-center gap-3 py-2 text-sm hover:text-blue-600">
              <span className="w-20 tabular-nums text-gray-500">قبلی {faNum(r.from)}</span>
              <ArrowLeft className="h-3.5 w-3.5 text-gray-400" aria-hidden />
              <span className="tabular-nums font-bold">تازه {faNum(r.to)}</span>
            </Link>
          ))}
        </div>
        {d && d.total > d.rows.length && <p className="text-[11px] text-gray-400">{faNum(d.rows.length)} از {faNum(d.total)} — با شماره جستجو کنید</p>}
        {d && !d.rows.length && <p className="text-xs text-gray-400">ردیفی پیدا نشد.</p>}
      </div>
    </Sheet>
  );
}
