/**
 * ثبت هوشمند فایل پرداخت سازمان (اقساط) — docs/plans/smart-entry.md «فاز ۲».
 *
 * منبع ردیف‌ها: اکسل/CSV همان‌طور که هست (بی هوش مصنوعی، تصمیم ۶) یا «people» که مدل از عکس/PDF خواند.
 * تطبیق افراد کار `matchOrgFile` است (کد پرسنلی ← کد ملی ← موبایل ← نام یکتا)؛ اینجا فقط سازمان، ماه و
 * واحد پول (ریال/تومان) پیدا و ثبت از `createSettlement` انجام می‌شود — همان مسیر «دریافت از سازمان».
 */

import type { AccSmartDoc, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { jalaliMonthName, toJalali } from "@/lib/club/jalali";
import { divRound } from "../invoices/calc";
import { dayValue, todayKey } from "../dates";
import { faNum, formatAmount, toLatinDigits } from "../money";
import { createSettlement, matchOrgFile, periodLabel, periodList, periodOf } from "../org-installments";
import type { Actor } from "../ledger/post";
import { big } from "./draft";
import {
  emptyOrgDraft, orgMissing, orgPerParty, orgTotal, type Duplicate, type OrgCheckContext, type OrgDraft, type OrgRow, type OrgRowMatch, type TreasuryOption,
} from "./draft-money";
import { normFa, parsePrintedDate, similarity, tokens } from "./match";
import type { Extracted } from "./read";

type Db = Prisma.TransactionClient | typeof prisma;

// ── ورودی ────────────────────────────────────────────────────────────────

/** متن جدولی `sheetText` (هر برگه «# نام» و هر ردیف با « | ») ← برگه‌ها */
export function sheetsFromText(text: string | null): string[][][] {
  if (!text) return [];
  const out: string[][][] = [];
  let cur: string[][] | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("# ")) {
      cur = [];
      out.push(cur);
      continue;
    }
    if (!cur || !line.includes("|")) continue;
    cur.push(line.split(" | ").map((c) => c.trim()));
  }
  return out.filter((s) => s.length > 1);
}

const PEOPLE_HEAD = ["نام", "کد پرسنلی", "کد ملی", "موبایل", "مبلغ"];

function sourceSheets(doc: Pick<AccSmartDoc, "pages" | "sourceText">, x: Extracted | null): string[][][] {
  const fromPeople = x?.people?.length ? [[PEOPLE_HEAD, ...x.people.map((p) => [p.name ?? "", p.employeeCode ?? "", p.nationalId ?? "", p.mobile ?? "", p.amount ?? ""])]] : [];
  const fromSheet = sheetsFromText(doc.sourceText);
  const isSheetFile = !(Array.isArray(doc.pages) && doc.pages.length);
  // اکسل خودش دقیق است؛ عکس/PDF ← آنچه مدل خواند (متن لایه‌ی PDF جدول درستی نمی‌سازد)
  return isSheetFile ? [...fromSheet, ...fromPeople] : [...fromPeople, ...fromSheet];
}

const BY: Record<string, OrgRowMatch> = { "کد پرسنلی": "code", "کد ملی": "nid", موبایل: "mobile", نام: "name" };

/** «1405/08»، «۱۴۰۵-۸»، «آبان ۱۴۰۵»، «آبان ماه 1405» ← «1405-08» */
export function parsePeriod(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = toLatinDigits(v);
  const m = t.match(/(14\d\d)\s*[/\-.]\s*(\d{1,2})(?!\d)/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[1]}-${m[2].padStart(2, "0")}`;
  const n = normFa(t);
  for (let mo = 1; mo <= 12; mo++) {
    const name = normFa(jalaliMonthName(mo));
    const re = new RegExp(`${name}(?: ماه)? (?:سال )?(14\\d\\d)`);
    const hit = n.match(re);
    if (hit) return `${hit[1]}-${String(mo).padStart(2, "0")}`;
  }
  return null;
}

/** ماه قبل/بعد «1405-01» − ۱ = «1404-12» */
export function shiftPeriod(p: string, by: number): string {
  const [y, m] = p.split("-").map(Number);
  const k = y * 12 + (m - 1) + by;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
}

// ── ساخت پیش‌نویس ─────────────────────────────────────────────────────────

interface Matched {
  orgId: string;
  orgName: string;
  rows: OrgRow[];
  hits: number;
}

async function matchWith(db: Db, org: { id: string; name: string }, sheets: string[][][], period: string): Promise<Matched | null> {
  let best: Matched | null = null;
  for (const sheet of sheets) {
    let m: Awaited<ReturnType<typeof matchOrgFile>>;
    try {
      m = await matchOrgFile(db, org.id, period, sheet);
    } catch {
      continue; // این برگه ستون مبلغ/شناسه ندارد
    }
    // سطر صفر (کسر نشد) چیزی ثبت نمی‌کند؛ غایب‌ها جدا در «قسط دارند و در فایل نیستند» می‌آیند
    const rows: OrgRow[] = m.rows.filter((r) => r.amount > 0n).map((r) => ({
      key: `r${r.line}`,
      text: r.text,
      amount: r.amount.toString(),
      partyId: r.partyId,
      partyName: r.name,
      by: r.by ? BY[r.by] ?? null : null,
    }));
    const hits = rows.filter((r) => r.partyId).length;
    if (!best || hits > best.hits) best = { orgId: org.id, orgName: org.name, rows, hits };
  }
  return best;
}

export interface OrgBuild {
  draft: OrgDraft;
  /** ردیف‌های جورشده / همه — برای تصمیم «این اکسل فایل سازمان است» */
  hits: number;
  rows: number;
}

/**
 * پیش‌نویس فایل سازمان. `force`: سازمان/ماه که کاربر انتخاب کرده (تطبیق دوباره).
 * بی هیچ برگه‌ی قابل‌خواندن، پیش‌نویس خالی با سازمان و ماه حدسی برمی‌گردد.
 */
export async function buildOrgDraft(
  db: Db,
  doc: Pick<AccSmartDoc, "pages" | "sourceText" | "note" | "title">,
  x: Extracted | null,
  force?: { orgId?: string | null; period?: string | null; currency?: "RIAL" | "TOMAN" | null },
): Promise<OrgBuild> {
  const d = emptyOrgDraft();
  const sheets = sourceSheets(doc, x);
  const orgs = await db.accInstallmentOrg.findMany({ where: { isActive: true, selfPay: false }, select: { id: true, name: true, partyId: true }, orderBy: { name: "asc" } });
  const today = todayKey();
  const textPeriod = parsePeriod(x?.period) ?? parsePeriod(doc.note) ?? parsePeriod(doc.title) ?? parsePeriod(doc.sourceText?.slice(0, 3000));
  const probe = force?.period ?? textPeriod ?? periodOf(today);

  // ── سازمان ──
  d.printedOrg = x?.orgName ?? null;
  const want = tokens(d.printedOrg ?? `${doc.title} ${doc.note ?? ""}`);
  const byName = orgs
    .map((o) => ({ o, score: similarity(want, tokens(o.name)) + (normFa(doc.sourceText?.slice(0, 2000)).includes(normFa(o.name)) ? 0.6 : 0) }))
    .filter((r) => r.score >= 0.5)
    .sort((a, b) => b.score - a.score)[0]?.o;
  let match: Matched | null = null;
  const forced = force?.orgId ? orgs.find((o) => o.id === force.orgId) ?? (await db.accInstallmentOrg.findUnique({ where: { id: force.orgId }, select: { id: true, name: true, partyId: true } })) : null;
  if (forced) {
    match = (await matchWith(db, forced, sheets, probe)) ?? { orgId: forced.id, orgName: forced.name, rows: [], hits: 0 };
    d.orgMatch = "manual";
  } else if (byName) {
    match = (await matchWith(db, byName, sheets, probe)) ?? { orgId: byName.id, orgName: byName.name, rows: [], hits: 0 };
    d.orgMatch = "name";
  } else {
    for (const o of orgs) {
      const m = await matchWith(db, o, sheets, probe);
      if (m && (!match || m.hits > match.hits)) match = m;
    }
    if (orgs.length === 1) {
      match ??= { orgId: orgs[0].id, orgName: orgs[0].name, rows: [], hits: 0 };
      d.orgMatch = "only";
    } else if (match && match.hits > 0) d.orgMatch = "rows";
    else if (match) {
      // ردیف‌ها خوانده شد ولی کسی جور نشد — سازمان را کاربر انتخاب کند، ردیف‌ها بمانند
      d.rows = match.rows;
      match = null;
    }
  }
  if (match) {
    d.orgId = match.orgId;
    d.orgName = match.orgName;
    d.rows = match.rows;
  }

  // ── واحد پول ──
  const headText = sheets.map((s) => s.slice(0, 15).flat().join(" ")).join(" ");
  let rial = force?.currency ? force.currency === "RIAL" : x?.currency === "RIAL" || /ریال|rial/i.test(headText);

  // ── ماه ──
  d.periodText = x?.period ?? null;
  if (force?.period) d.period = force.period;
  else if (textPeriod) d.period = textPeriod;
  else if (d.orgId) {
    // ماهی که بیشترین ردیف مبلغش درست «قابل دریافت» آن ماه است (این ماه، دو ماه قبل یا ماه بعد؛ برابر ← این ماه)
    let best = { p: periodOf(today), n: -1 };
    const cur = periodOf(today);
    for (const p of [cur, shiftPeriod(cur, -1), shiftPeriod(cur, -2), shiftPeriod(cur, 1)]) {
      const list = await periodList(db, d.orgId, p);
      const want = new Map(list.rows.map((r) => [r.partyId, r.toPay]));
      const n = d.rows.filter((r) => r.partyId && [big(r.amount), divRound(big(r.amount), 10n)].includes(want.get(r.partyId) ?? -1n)).length;
      if (n > best.n) best = { p, n };
    }
    d.period = best.p;
  }

  // ریال یا تومان: نسبت جمع فایل به قابل دریافت همان افراد (ریال ≈ ۱۰ برابر)
  if (!force?.currency && d.orgId && d.period && !rial) {
    const list = await periodList(db, d.orgId, d.period);
    const want = new Map(list.rows.map((r) => [r.partyId, r.toPay]));
    let a = 0n;
    let b = 0n;
    for (const r of d.rows) {
      const t = r.partyId ? want.get(r.partyId) ?? 0n : 0n;
      if (t > 0n) {
        a += big(r.amount);
        b += t;
      }
    }
    if (b > 0n && a >= b * 8n && a <= b * 12n) rial = true;
  }
  d.currency = rial ? "RIAL" : "TOMAN";
  if (rial) d.rows = d.rows.map((r) => ({ ...r, amount: divRound(big(r.amount), 10n).toString() }));
  if (x?.total) d.printedTotal = (rial ? divRound(big(x.total), 10n) : big(x.total)).toString();

  // ── واریز ──
  d.dateText = x?.date ?? null;
  d.date = parsePrintedDate(x?.date ?? null) ?? dayValue(today);
  d.trackingCode = x?.docNumber ?? null;
  if (d.orgId) {
    // بانک دریافت قبلی همین سازمان
    const last = await db.accOrgSettlement.findFirst({ where: { orgId: d.orgId, voidedAt: null }, orderBy: { createdAt: "desc" }, select: { moneyDocId: true } });
    const item = last ? await db.accMoneyItem.findFirst({ where: { moneyDocId: last.moneyDocId }, select: { treasuryId: true } }) : null;
    d.treasuryId = item?.treasuryId ?? null;
  }
  if (!d.treasuryId) {
    const banks = await db.accTreasury.findMany({ where: { isActive: true, kind: "BANK" }, select: { id: true }, take: 2 });
    if (banks.length === 1) d.treasuryId = banks[0].id;
  }
  return { draft: d, hits: d.rows.filter((r) => r.partyId).length, rows: d.rows.length };
}

/**
 * تطبیق دوباره با سازمان/ماه انتخاب‌شده — ردیف‌هایی که کاربر دستی انتخاب یا کنار گذاشته همان می‌مانند.
 */
export async function rematchOrg(db: Db, doc: Pick<AccSmartDoc, "pages" | "sourceText" | "note" | "title" | "extracted">, d: OrgDraft): Promise<OrgDraft> {
  const x = (doc.extracted ?? null) as unknown as Extracted | null;
  const { draft } = await buildOrgDraft(db, doc, x, { orgId: d.orgId, period: d.period, currency: d.currency });
  const prev = new Map(d.rows.map((r) => [r.key, r]));
  draft.rows = draft.rows.map((r) => {
    const p = prev.get(r.key);
    if (!p) return r;
    // مبلغ همان پیش‌نویس (شاید کاربر اصلاحش کرده؛ واحد پول هم همان است)
    if (p.by === "manual" && p.partyId) return { ...r, partyId: p.partyId, partyName: p.partyName, by: "manual", skip: p.skip, amount: p.amount };
    return { ...r, skip: p.skip, amount: p.amount };
  });
  // آنچه کاربر نوشته می‌ماند
  draft.orgMatch = d.orgId ? (d.orgMatch ?? "manual") : draft.orgMatch;
  draft.date = d.date ?? draft.date;
  draft.treasuryId = d.treasuryId ?? draft.treasuryId;
  draft.trackingCode = d.trackingCode ?? draft.trackingCode;
  draft.printedTotal = d.printedTotal ?? draft.printedTotal;
  draft.gapMissing = d.gapMissing;
  draft.note = d.note;
  return draft;
}

// ── زمینه‌ی کنترل ──────────────────────────────────────────────────────────

const tail = (t: { cardNo: string | null; accountNo: string | null; sheba: string | null }) => {
  const s = (t.cardNo || t.accountNo || t.sheba || "").replace(/\D/g, "");
  return s.length >= 4 ? s.slice(-4) : null;
};

export async function treasuryOptions(db: Db, kinds: ("BANK" | "CASH" | "POS")[]): Promise<TreasuryOption[]> {
  const rows = await db.accTreasury.findMany({ where: { isActive: true, kind: { in: kinds } }, orderBy: [{ kind: "asc" }, { code: "asc" }], select: { id: true, name: true, kind: true, cardNo: true, accountNo: true, sheba: true } });
  return rows.map((t) => ({ id: t.id, name: t.name, kind: t.kind, tail: tail(t) }));
}

export async function fileDuplicate(db: Db, doc: { id: string; fileHash: string | null }): Promise<Duplicate[]> {
  if (!doc.fileHash) return [];
  const same = await db.accSmartDoc.findFirst({ where: { id: { not: doc.id }, status: { not: "DISCARDED" }, fileHash: doc.fileHash }, select: { id: true, number: true, status: true } });
  return same ? [{ level: same.status === "POSTED" ? "red" : "amber", msg: `همین فایل قبلاً در مدرک ${faNum(same.number)} آپلود شده${same.status === "POSTED" ? " و ثبت شده است" : ""}`, href: `/admin/accounting/smart/${same.id}` }] : [];
}

/** شماره‌ی پیگیری در دریافت/پرداخت ثبت‌شده */
export async function trackingDuplicate(db: Db, code: string | null): Promise<Duplicate[]> {
  const c = code?.trim();
  if (!c || c.replace(/\D/g, "").length < 4) return [];
  const hit = await db.accMoneyItem.findFirst({ where: { trackingCode: { contains: c }, moneyDoc: { status: "POSTED" } }, select: { moneyDoc: { select: { id: true, number: true, kind: true } } } });
  return hit ? [{ level: "red", msg: `شماره‌ی پیگیری ${c} قبلاً در ${hit.moneyDoc.kind === "RECEIPT" ? "دریافت" : "سند"} ${faNum(hit.moneyDoc.number)} ثبت شده است`, href: `/admin/accounting/money/${hit.moneyDoc.id}` }] : [];
}

export async function orgContext(db: Db, doc: { id: string; fileHash: string | null }, d: OrgDraft): Promise<OrgCheckContext> {
  const [orgs, treasuries, fileDup, trackDup] = await Promise.all([
    db.accInstallmentOrg.findMany({ where: { isActive: true, selfPay: false }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    treasuryOptions(db, ["BANK", "CASH"]),
    fileDuplicate(db, doc),
    trackingDuplicate(db, d.trackingCode),
  ]);
  const people: OrgCheckContext["people"] = {};
  const duplicates: Duplicate[] = [...fileDup, ...trackDup];
  if (d.orgId) {
    const items = await db.accOrgInstallment.findMany({
      where: { contract: { orgId: d.orgId, status: "ACTIVE" } },
      select: { amount: true, paid: true, contract: { select: { partyId: true, customerName: true } } },
    });
    for (const i of items) {
      const p = people[i.contract.partyId] ?? { name: i.contract.customerName, toPay: "0", open: "0" };
      p.open = (big(p.open) + i.amount - i.paid).toString();
      people[i.contract.partyId] = p;
    }
    if (d.period) {
      const list = await periodList(db, d.orgId, d.period);
      for (const r of list.rows) {
        const p = people[r.partyId] ?? { name: r.name, toPay: "0", open: "0" };
        p.toPay = r.toPay.toString();
        people[r.partyId] = p;
      }
      const prev = await db.accOrgSettlement.findMany({ where: { orgId: d.orgId, period: d.period, voidedAt: null }, select: { number: true, amount: true } });
      const total = orgTotal(d);
      for (const s of prev) {
        duplicates.push({
          level: s.amount === total ? "red" : "amber",
          msg: `برای ${periodLabel(d.period)} همین سازمان قبلاً دریافت ${faNum(s.number)} به مبلغ ${formatAmount(s.amount)} ثبت شده${s.amount === total ? " — همین مبلغ؛ تکراری است؟" : ""}`,
          href: `/admin/accounting/installment-orgs/${d.orgId}`,
        });
      }
    }
    // ⚠️ فقط اگر واقعاً قسط باز دارد؛ مانده‌ی صفر = در سازمان نیست
    for (const [k, v] of Object.entries(people)) if (big(v.open) <= 0n && big(v.toPay) <= 0n) delete people[k];
  }
  return { today: dayValue(todayKey()), orgs, treasuries, people, periodLabel: d.period ? periodLabel(d.period) : null, duplicates };
}

// ── ثبت ──────────────────────────────────────────────────────────────────

export async function postOrg(tx: Prisma.TransactionClient, doc: AccSmartDoc, d: OrgDraft, ctx: OrgCheckContext, actor: Actor) {
  const rows = [...orgPerParty(d)].map(([partyId, amount]) => ({ partyId, amount }));
  const gaps = d.gapMissing ? orgMissing(d, ctx).map((m) => ({ partyId: m.partyId, reason: "UNKNOWN", note: "در فایل سازمان نبود (ثبت هوشمند)" })) : [];
  const st = await createSettlement(
    tx,
    {
      orgId: d.orgId!,
      period: d.period!,
      treasuryId: d.treasuryId!,
      date: new Date(`${d.date}T00:00:00.000Z`),
      trackingCode: d.trackingCode,
      note: [`ثبت هوشمند ${faNum(doc.number)}`, d.note].filter(Boolean).join(" — "),
      fileName: doc.title.slice(0, 200),
      rows,
      gaps,
    },
    actor,
  );
  return { moneyDocId: st.moneyDocId, label: `دریافت اقساط ${faNum(st.number)} (${periodLabel(st.period)}، ${faNum(rows.length)} نفر)` };
}

/** برای نمایش ماه‌ها در فرم: این ماه و ۱۱ ماه قبل */
export function recentPeriods(): { value: string; label: string }[] {
  const j = toJalali(todayKey());
  const cur = `${j.year}-${String(j.month).padStart(2, "0")}`;
  return Array.from({ length: 13 }, (_, i) => shiftPeriod(cur, 1 - i)).map((p) => ({ value: p, label: periodLabel(p) }));
}
