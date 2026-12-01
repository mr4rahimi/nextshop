"use client";

/**
 * گزارش اقساط اشخاص — یک سطر برای هر شخص با قسط: سازمان‌ها (پیوند)، خریدها، قسط دریافت‌شده/مانده، مبلغ مانده، معوق،
 * قسط بعدی و آخرین سررسید. روی نام ← پرونده‌ی اقساط همان‌جا. `?orgId=&state=&q=&p=` (p = پرونده‌ی باز). بخش ۹.۵
 */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Download, ExternalLink, Plus, Search } from "lucide-react";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount } from "@/lib/accounting/money";
import { api, Badge, btn, Card, Chips, Empty, ErrorText, inputCls, PageHeader, Sheet, Stat } from "../ui";
import PartyPicker from "../PartyPicker";
import { B, orgColor, type OrgLite } from "./shared";
import { NewContractSheet, PersonSheet } from "./PersonInstallments";

interface Row {
  partyId: string;
  name: string;
  mobile: string | null;
  nationalId: string | null;
  employeeCode: string | null;
  orgs: { id: string; name: string; color: string | null; selfPay: boolean }[];
  contracts: number;
  open: number;
  pending: number;
  total: string;
  installments: number;
  paidCount: number;
  leftCount: number;
  remaining: string;
  overdue: string;
  overdueCount: number;
  nextDue: string | null;
  lastDue: string | null;
}
interface Data {
  rows: Row[];
  truncated: boolean;
  counts: { open: number; late: number; pending: number; done: number; all: number };
  totals: { remaining: string; overdue: string; leftCount: number };
  orgs: (OrgLite & { months: number; monthsMin: number | null; monthsMax: number | null })[];
  can: { manage: boolean; settle: boolean; sell: boolean };
}
type State = "open" | "late" | "pending" | "done" | "all";

export default function PeopleReport() {
  const sp = useSearchParams();
  const router = useRouter();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [orgId, setOrgId] = useState(sp.get("orgId") ?? "");
  const [state, setState] = useState<State>((sp.get("state") as State) || "open");
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [person, setPerson] = useState<{ id: string; name: string } | null>(sp.get("p") ? { id: sp.get("p")!, name: "" } : null);
  const [picking, setPicking] = useState(false);
  const [newFor, setNewFor] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (orgId) p.set("orgId", orgId);
    p.set("state", state);
    api<Data>(`/api/admin/accounting/installment-orgs/people?${p}`)
      .then((x) => {
        setD(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [q, orgId, state]);
  useEffect(() => {
    const h = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(h);
  }, [load, q]);
  // نشانی قابل اشتراک
  useEffect(() => {
    const p = new URLSearchParams();
    if (orgId) p.set("orgId", orgId);
    if (state !== "open") p.set("state", state);
    if (q.trim()) p.set("q", q.trim());
    router.replace(`?${p}`, { scroll: false });
  }, [orgId, state, q, router]);

  const canEdit = !!d && (d.can.sell || d.can.settle || d.can.manage);
  const csv = () => {
    if (!d) return;
    const head = ["نام", "موبایل", "کد ملی", "کد پرسنلی", "سازمان", "تعداد خرید", "کل قسط‌ها", "قسط دریافت‌شده", "قسط مانده", "مبلغ مانده", "معوق", "قسط بعدی", "آخرین سررسید"];
    const lines = d.rows.map((r) => [r.name, r.mobile ?? "", r.nationalId ?? "", r.employeeCode ?? "", r.orgs.map((o) => o.name).join(" / "), r.contracts, r.installments, r.paidCount, r.leftCount, r.remaining, r.overdue, r.nextDue ? formatJalali(new Date(r.nextDue)) : "", r.lastDue ? formatJalali(new Date(r.lastDue)) : ""]);
    const text = [head, ...lines].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
    a.download = "اقساط-اشخاص.csv";
    a.click();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="اقساط اشخاص"
        help="accountingOrgPeople"
        back={{ href: "/admin/accounting/installment-orgs", label: "اقساط سازمانی" }}
        desc="هر کسی که قسط دارد، با همه‌ی خریدهایش جدا: چند قسط دریافت شده، چند قسط و چه مبلغی مانده. روی نام بزنید."
        actions={
          <>
            {d && d.rows.length > 0 && (
              <button onClick={csv} className={btn.soft}>
                <Download className="h-4 w-4" aria-hidden /> اکسل
              </button>
            )}
            {canEdit && (
              <button onClick={() => setPicking(true)} className={btn.primary}>
                <Plus className="h-4 w-4" aria-hidden /> قسط‌بندی تازه
              </button>
            )}
          </>
        }
      />
      {d && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="مبلغ مانده‌ی همین فهرست" value={formatAmount(B(d.totals.remaining))} tone="blue" />
          <Stat label="معوق" value={formatAmount(B(d.totals.overdue))} tone={B(d.totals.overdue) > 0n ? "red" : "gray"} />
          <Stat label="قسط‌های مانده" value={faNum(d.totals.leftCount)} sub={`${faNum(d.rows.length)} نفر`} />
        </div>
      )}
      <div className="grid gap-2 md:grid-cols-[1fr_16rem]">
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="نام، موبایل، کد ملی یا پرسنلی" className={`${inputCls} pr-9`} />
        </div>
        <select value={orgId} onChange={(e) => setOrgId(e.target.value)} className={inputCls} aria-label="سازمان">
          <option value="">همه‌ی سازمان‌ها</option>
          {d?.orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      <Chips<State>
        value={state}
        onChange={setState}
        options={[
          { value: "open", label: "قسط باز", count: d?.counts.open },
          { value: "late", label: "معوق", count: d?.counts.late },
          { value: "pending", label: "منتظر قسط‌بندی", count: d?.counts.pending },
          { value: "done", label: "تسویه", count: d?.counts.done },
          { value: "all", label: "همه", count: d?.counts.all },
        ]}
      />
      <ErrorText>{error}</ErrorText>
      {d && d.rows.length > 0 ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-white/5">
              <tr>
                <th className="px-3 py-2 text-right">شخص</th>
                <th className="px-3 py-2 text-right">سازمان</th>
                <th className="px-3 py-2 text-right">قسط‌ها</th>
                <th className="px-3 py-2 text-left">مانده</th>
                <th className="px-3 py-2 text-left">معوق</th>
                <th className="px-3 py-2 text-right">قسط بعدی</th>
                <th className="px-3 py-2 text-right">آخرین سررسید</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-white/5">
              {d.rows.map((r) => (
                <tr key={r.partyId} className="hover:bg-gray-50 dark:hover:bg-white/5">
                  <td className="px-3 py-2">
                    <button onClick={() => setPerson({ id: r.partyId, name: r.name })} className="text-right font-black text-blue-700 hover:underline dark:text-blue-300">
                      {r.name}
                    </button>
                    <p className="text-[11px] text-gray-500">
                      {r.mobile ? <span dir="ltr">{faNum(r.mobile)}</span> : "بی موبایل"}
                      {r.employeeCode && ` · پرسنلی ${faNum(r.employeeCode)}`}
                      {` · ${faNum(r.contracts)} خرید`}
                      {r.pending > 0 && (
                        <span className="mr-1">
                          <Badge tone="amber">منتظر قسط‌بندی</Badge>
                        </span>
                      )}
                    </p>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {r.orgs.map((o) => (
                        <Link key={o.id} href={`/admin/accounting/installment-orgs/${o.id}`} className="rounded-full px-2 py-0.5 text-[11px] font-bold hover:underline" style={{ color: orgColor(o.color), background: `${orgColor(o.color)}14` }}>
                          {o.name}
                        </Link>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <b className="tabular-nums">{faNum(r.paidCount)}</b> از {faNum(r.installments)} دریافت
                    <span className="block text-[11px] text-gray-500">{r.leftCount ? `${faNum(r.leftCount)} قسط مانده` : "تسویه"}</span>
                  </td>
                  <td className="px-3 py-2 text-left font-black tabular-nums">{B(r.remaining) > 0n ? formatAmount(B(r.remaining)) : <span className="text-emerald-600">تسویه</span>}</td>
                  <td className="px-3 py-2 text-left tabular-nums">
                    {B(r.overdue) > 0n ? (
                      <span className="font-bold text-red-600">
                        {formatAmount(B(r.overdue))}
                        <span className="block text-[10px]">{faNum(r.overdueCount)} قسط</span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">{r.nextDue ? formatJalali(new Date(r.nextDue)) : "—"}</td>
                  <td className="px-3 py-2 text-xs">{r.lastDue ? formatJalali(new Date(r.lastDue)) : "—"}</td>
                  <td className="px-2 py-2">
                    <Link href={`/admin/accounting/parties/${r.partyId}`} className="text-gray-400 hover:text-blue-600" title="صورت‌حساب کامل" aria-label={`صورت‌حساب ${r.name}`}>
                      <ExternalLink className="h-4 w-4" aria-hidden />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.truncated && <p className="border-t border-gray-100 px-4 py-2 text-[11px] text-gray-500 dark:border-white/5">فقط ۳٬۰۰۰ نفر اول — جستجو یا فیلتر کنید.</p>}
        </Card>
      ) : (
        d && <Empty title="کسی پیدا نشد" desc={state === "pending" ? "خریدی منتظر قسط‌بندی نیست." : "جستجو یا فیلتر را عوض کنید."} />
      )}

      {person && (
        <PersonSheet
          partyId={person.id}
          name={person.name || d?.rows.find((r) => r.partyId === person.id)?.name || "شخص"}
          onClose={() => setPerson(null)}
          onChanged={load}
        />
      )}
      {picking && (
        <Sheet open onClose={() => setPicking(false)} title="قسط‌بندی تازه — انتخاب شخص" help="accountingOrgPeople">
          <PartyPicker
            value={null}
            onChange={(p) => {
              if (!p) return;
              setPicking(false);
              setNewFor({ id: p.id, name: p.name });
            }}
          />
        </Sheet>
      )}
      {newFor && d && (
        <NewContractSheet
          party={newFor}
          orgs={d.orgs}
          onClose={() => setNewFor(null)}
          onDone={() => {
            const p = newFor;
            setNewFor(null);
            load();
            setPerson(p);
          }}
        />
      )}
    </div>
  );
}
