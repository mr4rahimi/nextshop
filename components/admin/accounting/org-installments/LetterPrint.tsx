"use client";

/**
 * چاپ نامه‌ی ماهانه‌ی اقساط سازمانی — A4: سربرگ، شماره/تاریخ/پیوست، متن، امضا و مهر، رونوشت؛
 * جدول افراد در پیوست (صفحه‌ی بعد) یا زیر متن. `?auto=1` ← پنجره‌ی چاپ. docs/plans/org-installments.md بخش ۸
 */

import { Fragment, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { formatJalali } from "@/lib/club/jalali";
import { amountToWords, faNum, formatAmount } from "@/lib/accounting/money";
import { api } from "../ui";
import { B } from "./shared";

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
}
interface View {
  letter: {
    numberText: string;
    label: string;
    date: string;
    recipient: string;
    subject: string;
    body: string;
    closing: string;
    rows: Row[];
    totalGross: string;
    totalNet: string;
    overdue: string;
    people: number;
    voidedAt: string | null;
    org: { name: string; commissionBp: number; contractNo: string | null };
  };
  settings: { bismillah: boolean; signerName: string; signerTitle: string; cc: string; table: "attachment" | "inline"; showStamp: boolean; showSignature: boolean };
  store: { name: string; logo: string | null; phone: string; address: string; stampImage: string | null; signatureImage: string | null };
}

export default function LetterPrint({ id }: { id: string }) {
  const sp = useSearchParams();
  const [d, setD] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<View>(`/api/admin/accounting/installment-orgs/letters/${id}`)
      .then(setD)
      .catch((e) => setError(e.message));
  }, [id]);
  useEffect(() => {
    const html = document.documentElement;
    const dark = html.classList.contains("dark");
    html.classList.remove("dark");
    return () => {
      if (dark) html.classList.add("dark");
    };
  }, []);
  useEffect(() => {
    if (!d || sp.get("auto") !== "1") return;
    const t = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(t);
  }, [d, sp]);
  if (error) return <p className="p-6 text-sm text-red-600">{error}</p>;
  if (!d) return <p className="p-6 text-sm text-gray-500">…</p>;
  const l = d.letter;
  const s = d.settings;
  const attach = s.table === "attachment";
  const gross = B(l.totalGross);
  const net = B(l.totalNet);
  const cc = s.cc
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

  const Head = (
    <div className="flex items-start justify-between gap-4 border-b-2 border-black pb-3">
      <div className="flex min-w-0 items-center gap-3">
        {d.store.logo && <img src={d.store.logo} alt="" className="h-14 w-14 object-contain" />}
        <p className="text-lg font-black">{d.store.name}</p>
      </div>
      {s.bismillah && <p className="pt-1 text-sm font-bold">بسمه تعالی</p>}
      <div className="w-44 shrink-0 space-y-0.5 text-[12px]">
        <p>
          شماره: <b>{l.numberText}</b>
        </p>
        <p>
          تاریخ: <b>{formatJalali(new Date(l.date))}</b>
        </p>
        <p>
          پیوست: <b>{attach ? "دارد" : "ندارد"}</b>
        </p>
      </div>
    </div>
  );
  const Foot = (d.store.address || d.store.phone) && (
    <div className="mt-auto border-t border-gray-400 pt-2 text-center text-[10.5px] text-gray-700">
      {d.store.address}
      {d.store.address && d.store.phone && " — "}
      {d.store.phone && <span>تلفن {faNum(d.store.phone)}</span>}
    </div>
  );
  const Table = (
    <table className="mt-3 w-full border-collapse text-center text-[11px]">
      <thead>
        <tr className="bg-gray-100">
          {["ردیف", "نام و نام خانوادگی", "کد پرسنلی", "کد ملی", "شماره‌ی قرارداد", "تاریخ خرید", "مبلغ خرید", "قسط", "کسر این ماه", "معوق قبلی", "جمع کسر"].map((h) => (
            <th key={h} className="border border-black px-1 py-1 font-black">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {l.rows.map((r, i) => (
          <tr key={`${r.contract}-${i}`} className="break-inside-avoid">
            <td className="border border-black px-1 py-0.5">{faNum(i + 1)}</td>
            <td className="border border-black px-1 py-0.5 text-right">{r.name}</td>
            <td className="border border-black px-1 py-0.5">{r.employeeCode ? faNum(r.employeeCode) : ""}</td>
            <td className="border border-black px-1 py-0.5">{r.nationalId ? faNum(r.nationalId) : ""}</td>
            <td className="border border-black px-1 py-0.5">{faNum(r.contract)}</td>
            <td className="border border-black px-1 py-0.5">{formatJalali(new Date(r.buyDate))}</td>
            <td className="border border-black px-1 py-0.5 tabular-nums">{formatAmount(B(r.total))}</td>
            <td className="border border-black px-1 py-0.5">{r.seq ? `${faNum(r.seq)} از ${faNum(r.months)}` : ""}</td>
            <td className="border border-black px-1 py-0.5 tabular-nums">{B(r.due) > 0n ? formatAmount(B(r.due)) : ""}</td>
            <td className="border border-black px-1 py-0.5 tabular-nums">{B(r.overdue) > 0n ? formatAmount(B(r.overdue)) : ""}</td>
            <td className="border border-black px-1 py-0.5 font-bold tabular-nums">{formatAmount(B(r.sum))}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="bg-gray-100 font-black">
          <td colSpan={10} className="border border-black px-2 py-1 text-right">
            جمع کسر از حقوق ({faNum(l.people)} نفر)
          </td>
          <td className="border border-black px-1 py-1 tabular-nums">{formatAmount(gross)}</td>
        </tr>
        {net !== gross && (
          <>
            <tr>
              <td colSpan={10} className="border border-black px-2 py-1 text-right">
                سهم آن سازمان ({faNum(l.org.commissionBp / 100)}٪)
              </td>
              <td className="border border-black px-1 py-1 tabular-nums">{formatAmount(gross - net)}</td>
            </tr>
            <tr className="font-black">
              <td colSpan={10} className="border border-black px-2 py-1 text-right">
                قابل واریز به حساب فروشگاه
              </td>
              <td className="border border-black px-1 py-1 tabular-nums">{formatAmount(net)}</td>
            </tr>
          </>
        )}
      </tfoot>
    </table>
  );
  const Sign = (
    <div className="mt-8 flex justify-end">
      <div className="relative w-60 text-center">
        <p className="font-black">{s.signerName || " "}</p>
        <p>{s.signerTitle}</p>
        <div className="relative mt-1 flex h-24 items-center justify-center">
          {s.showSignature && d.store.signatureImage && <img src={d.store.signatureImage} alt="" className="absolute h-16 object-contain" />}
          {s.showStamp && d.store.stampImage && <img src={d.store.stampImage} alt="" className="absolute h-24 object-contain opacity-90" />}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-100 text-black [color-scheme:light] print:bg-white" dir="rtl">
      <style>{`@page { size: A4; margin: 14mm; } @media print { body { background: #fff !important; } .sheet { box-shadow: none !important; margin: 0 !important; min-height: auto !important; } .page-break { break-before: page; } thead { display: table-header-group; } }`}</style>
      <div className="flex gap-2 border-b border-gray-200 bg-white px-4 py-2.5 print:hidden">
        <button onClick={() => window.print()} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-bold text-white">
          🖨️ چاپ
        </button>
        <span className="self-center text-xs text-gray-500">برای PDF در پنجره‌ی چاپ «ذخیره به‌صورت PDF» را بزنید.</span>
      </div>
      <div className="sheet mx-auto my-4 flex min-h-[269mm] max-w-[182mm] flex-col bg-white p-8 text-[13px] leading-8 shadow print:p-0">
        {Head}
        {l.voidedAt && <p className="mt-2 border-2 border-red-600 text-center font-black text-red-600">این نامه باطل شده است</p>}
        <div className="mt-6 space-y-1">
          <p className="font-black">{l.recipient}</p>
          <p>
            <b>موضوع:</b> {l.subject}
          </p>
        </div>
        <div className="mt-4 whitespace-pre-line text-justify">{l.body}</div>
        {!attach && Table}
        {l.closing && <p className="mt-4">{l.closing}</p>}
        {Sign}
        {cc.length > 0 && (
          <div className="mt-2 text-[11px] leading-6">
            {cc.map((x, i) => (
              <Fragment key={i}>
                <p>رونوشت: {x}</p>
              </Fragment>
            ))}
          </div>
        )}
        {Foot}
      </div>
      {attach && (
        <div className="sheet page-break mx-auto my-4 max-w-[182mm] bg-white p-8 text-[13px] leading-7 shadow print:p-0">
          <div className="border-b-2 border-black pb-2 text-center">
            <p className="font-black">
              پیوست نامه‌ی شماره‌ی {l.numberText} مورخ {formatJalali(new Date(l.date))}
            </p>
            <p className="text-[12px]">
              فهرست کسر اقساط {l.label} همکاران {l.org.name}
              {l.org.contractNo && ` — قرارداد ${l.org.contractNo}`}
            </p>
          </div>
          {Table}
          <p className="mt-3 text-[12px]">
            جمع کسر از حقوق: <b>{formatAmount(gross)} تومان</b> ({amountToWords(gross)} تومان)
            {net !== gross && (
              <>
                {" "}
                — قابل واریز: <b>{formatAmount(net)} تومان</b> ({amountToWords(net)} تومان)
              </>
            )}
          </p>
          {B(l.overdue) > 0n && <p className="text-[11px]">ستون «معوق قبلی»: اقساط ماه‌های گذشته که هنوز کسر و واریز نشده‌اند.</p>}
          {Sign}
        </div>
      )}
    </div>
  );
}
