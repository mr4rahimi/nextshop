/**
 * اقساط سازمانی — نامه‌ی رسمی ماهانه به سازمان (درخواست کسر از حقوق). docs/plans/org-installments.md بخش ۸.
 *
 * پیش‌نویس = متن پیش‌فرض (تنظیمات نامه، یا متن ویژه‌ی همان سازمان) با جای‌نگهدارها پر شده + جدول هر قرارداد:
 * قسط همان ماه و معوق ماه‌های قبل، **به مبلغ کسر از حقوق** (ناخالص، پیش از پورسانت سازمان).
 * ذخیره = اسنپ‌شات جدول و متن (شماره‌ی پشت‌سرهم)؛ متن بعداً ویرایش می‌شود، جدول فقط با «به‌روزرسانی جدول».
 */

import type { AccInstallmentOrg, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AccError } from "./errors";
import { GLOBAL_SEQ, nextNumber } from "./ledger/sequence";
import { amountToWords, faNum, formatAmount } from "./money";
import { grossOfNet } from "./org-adjust";
import { periodLabel, periodRange } from "./org-installments";
import type { Actor } from "./ledger/post";
import { todayKey } from "./dates";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export interface LetterSettings {
  /** پیشوند شماره‌ی نامه، مثلاً «ف/» */
  numberPrefix: string;
  bismillah: boolean;
  subject: string;
  body: string;
  closing: string;
  signerName: string;
  signerTitle: string;
  /** حساب واریز: «شبای IR… بانک ملی به نام …» */
  bankInfo: string;
  /** رونوشت */
  cc: string;
  /** جدول: پیوست جدا (صفحه‌ی بعد) یا زیر متن */
  table: "attachment" | "inline";
  showStamp: boolean;
  showSignature: boolean;
}

export const DEFAULT_LETTER: LetterSettings = {
  numberPrefix: "",
  bismillah: true,
  subject: "درخواست کسر اقساط {ماه} همکاران محترم",
  body:
    "با سلام و احترام،\n" +
    "به استحضار می‌رساند تعدادی از همکاران محترم آن {سازمان}{قرارداد} از این فروشگاه به‌صورت اقساطی خرید نموده‌اند. " +
    "خواهشمند است دستور فرمایید اقساط {ماه} نامبردگان (فهرست پیوست، {تعداد} نفر) جمعاً به مبلغ {جمع_کسر} تومان ({جمع_کسر_حروف} تومان) " +
    "از حقوق ایشان کسر و {بند_پورسانت}به حساب این فروشگاه واریز گردد.{بند_معوق}\n" +
    "{حساب}",
  closing: "پیشاپیش از همکاری صمیمانه‌ی آن {سازمان} سپاسگزاریم.",
  signerName: "",
  signerTitle: "مدیر فروشگاه",
  bankInfo: "",
  cc: "",
  table: "attachment",
  showStamp: true,
  showSignature: true,
};

/** جای‌نگهدارها برای راهنمای رابط */
export const PLACEHOLDERS: { key: string; desc: string }[] = [
  { key: "{سازمان}", desc: "نام سازمان" },
  { key: "{گیرنده}", desc: "گیرنده‌ی نامه" },
  { key: "{ماه}", desc: "ماه، مثلاً «آذر ۱۴۰۵»" },
  { key: "{تعداد}", desc: "تعداد نفرات" },
  { key: "{جمع_کسر}", desc: "جمع کسر از حقوق (این ماه + معوق)" },
  { key: "{جمع_کسر_حروف}", desc: "همان به حروف" },
  { key: "{قسط_ماه}", desc: "کسر همین ماه" },
  { key: "{معوق}", desc: "معوق ماه‌های قبل" },
  { key: "{مبلغ_واریز}", desc: "مبلغ واریز به فروشگاه (بعد از پورسانت)" },
  { key: "{مبلغ_واریز_حروف}", desc: "همان به حروف" },
  { key: "{پورسانت}", desc: "درصد پورسانت سازمان" },
  { key: "{بند_پورسانت}", desc: "اگر پورسانت دارد: «پس از کسر سهم ٪… آن سازمان، مبلغ … تومان »" },
  { key: "{بند_معوق}", desc: "اگر معوق دارد: یک جمله درباره‌ی معوق ماه‌های قبل" },
  { key: "{حساب}", desc: "حساب واریز (از تنظیمات نامه)" },
  { key: "{قرارداد}", desc: "«طبق قرارداد شماره‌ی …» اگر شماره‌ی قرارداد سازمان ثبت شده" },
  { key: "{فروشگاه}", desc: "نام فروشگاه" },
];

const clip = (v: unknown, max: number, fallback: string) => (typeof v === "string" ? v.slice(0, max) : fallback);

export function normalizeLetterSettings(raw: unknown): LetterSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof LetterSettings, unknown>>;
  const d = DEFAULT_LETTER;
  return {
    numberPrefix: clip(r.numberPrefix, 20, d.numberPrefix),
    bismillah: typeof r.bismillah === "boolean" ? r.bismillah : d.bismillah,
    subject: clip(r.subject, 300, d.subject) || d.subject,
    body: clip(r.body, 5000, d.body) || d.body,
    closing: clip(r.closing, 1000, d.closing),
    signerName: clip(r.signerName, 120, d.signerName),
    signerTitle: clip(r.signerTitle, 120, d.signerTitle),
    bankInfo: clip(r.bankInfo, 500, d.bankInfo),
    cc: clip(r.cc, 1000, d.cc),
    table: r.table === "inline" ? "inline" : "attachment",
    showStamp: typeof r.showStamp === "boolean" ? r.showStamp : d.showStamp,
    showSignature: typeof r.showSignature === "boolean" ? r.showSignature : d.showSignature,
  };
}

export async function getLetterSettings(db: Db) {
  const s = await db.accSettings.findUnique({ where: { id: "singleton" }, select: { orgLetter: true } });
  return normalizeLetterSettings(s?.orgLetter);
}

export async function saveLetterSettings(tx: Tx, input: unknown) {
  const v = normalizeLetterSettings(input);
  await tx.accSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton", orgLetter: v as unknown as Prisma.InputJsonValue }, update: { orgLetter: v as unknown as Prisma.InputJsonValue } });
  return v;
}

// ───────────────────────── جدول ─────────────────────────

export interface LetterRow {
  name: string;
  employeeCode: string | null;
  nationalId: string | null;
  contract: number;
  buyDate: string;
  /** مبلغ خرید */
  total: string;
  /** «۳ از ۶» — قسط همین ماه */
  seq: number | null;
  months: number;
  /** کسر همین ماه (ناخالص) */
  due: string;
  /** معوق ماه‌های قبل (ناخالص) */
  overdue: string;
  sum: string;
  /** سهم فروشگاه (بعد از پورسانت) */
  net: string;
}

export async function letterRows(db: Db, orgId: string, period: string) {
  const { start, end } = periodRange(period);
  const contracts = await db.accOrgContract.findMany({
    where: { orgId, status: { in: ["ACTIVE", "DONE"] } },
    include: { items: { orderBy: { seq: "asc" } } },
    orderBy: [{ customerName: "asc" }, { number: "asc" }],
  });
  const rows: LetterRow[] = [];
  let gross = 0n;
  let net = 0n;
  let overdueAll = 0n;
  let dueAll = 0n;
  const people = new Set<string>();
  for (const c of contracts) {
    let dueNet = 0n;
    let overNet = 0n;
    let seq: number | null = null;
    for (const i of c.items) {
      const rest = i.amount - i.paid;
      if (rest <= 0n) continue;
      if (i.dueDate >= start && i.dueDate < end) {
        dueNet += rest;
        seq ??= i.seq;
      } else if (i.dueDate < start) overNet += rest;
    }
    if (dueNet <= 0n && overNet <= 0n) continue;
    const due = grossOfNet(dueNet, c.commissionBp);
    const over = grossOfNet(overNet, c.commissionBp);
    rows.push({
      name: c.customerName,
      employeeCode: c.employeeCode,
      nationalId: c.nationalId,
      contract: c.number,
      buyDate: c.createdAt.toISOString(),
      total: c.total.toString(),
      seq,
      months: c.items.length,
      due: due.toString(),
      overdue: over.toString(),
      sum: (due + over).toString(),
      net: (dueNet + overNet).toString(),
    });
    gross += due + over;
    dueAll += due;
    overdueAll += over;
    net += dueNet + overNet;
    people.add(c.partyId);
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, "fa") || a.contract - b.contract);
  return { rows, totalGross: gross, totalNet: net, due: dueAll, overdue: overdueAll, people: people.size };
}

// ───────────────────────── متن ─────────────────────────

export async function storeIdentity(db: Db) {
  const [st, acc] = await Promise.all([
    db.storeSettings.findUnique({ where: { id: "singleton" }, select: { storeName: true, storeLogo: true, sitePhone: true, siteAddress: true } }),
    db.accSettings.findUnique({ where: { id: "singleton" }, select: { sellerName: true, sellerPhone: true, sellerAddress: true, sellerEconomicCode: true, stampImage: true, signatureImage: true } }),
  ]);
  return {
    name: acc?.sellerName || st?.storeName || "",
    logo: st?.storeLogo ?? null,
    phone: acc?.sellerPhone || st?.sitePhone || "",
    address: acc?.sellerAddress || st?.siteAddress || "",
    economicCode: acc?.sellerEconomicCode ?? null,
    stampImage: acc?.stampImage ?? null,
    signatureImage: acc?.signatureImage ?? null,
  };
}

export function fillTemplate(
  text: string,
  v: { org: Pick<AccInstallmentOrg, "name" | "commissionBp" | "contractNo">; recipient: string; period: string; people: number; totalGross: bigint; totalNet: bigint; due: bigint; overdue: bigint; bankInfo: string; store: string },
) {
  const pct = `${faNum(v.org.commissionBp / 100)}٪`;
  const map: Record<string, string> = {
    "{سازمان}": v.org.name,
    "{گیرنده}": v.recipient,
    "{ماه}": periodLabel(v.period),
    "{تعداد}": faNum(v.people),
    "{جمع_کسر}": formatAmount(v.totalGross),
    "{جمع_کسر_حروف}": amountToWords(v.totalGross),
    "{قسط_ماه}": formatAmount(v.due),
    "{معوق}": formatAmount(v.overdue),
    "{مبلغ_واریز}": formatAmount(v.totalNet),
    "{مبلغ_واریز_حروف}": amountToWords(v.totalNet),
    "{پورسانت}": pct,
    "{بند_پورسانت}": v.org.commissionBp > 0 && v.totalNet !== v.totalGross ? `پس از کسر سهم ${pct} آن سازمان، مبلغ ${formatAmount(v.totalNet)} تومان ` : "",
    "{بند_معوق}": v.overdue > 0n ? ` گفتنی است ${formatAmount(v.overdue)} تومان از این مبلغ، اقساط کسرنشده‌ی ماه‌های قبل است.` : "",
    "{حساب}": v.bankInfo ? `حساب واریز: ${v.bankInfo}` : "",
    "{قرارداد}": v.org.contractNo ? ` طبق قرارداد شماره‌ی ${v.org.contractNo}` : "",
    "{فروشگاه}": v.store,
  };
  return text.replace(/\{[^{}\s]+\}/g, (k) => (k in map ? map[k] : k)).replace(/\n{3,}/g, "\n\n").trim();
}

/** پیش‌نویس نامه‌ی یک ماه: متن پرشده + جدول */
export async function letterDraft(db: Db, orgId: string, period: string) {
  const org = await db.accInstallmentOrg.findUnique({ where: { id: orgId } });
  if (!org) throw new AccError("سازمان پیدا نشد", 404);
  if (org.selfPay) throw new AccError("اقساط شخصی نامه‌ی سازمانی ندارد");
  const [settings, table, store, prev] = await Promise.all([
    getLetterSettings(db),
    letterRows(db, orgId, period),
    storeIdentity(db),
    db.accOrgLetter.findMany({ where: { orgId, period, voidedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, number: true, createdAt: true } }),
  ]);
  const recipient = org.letterRecipient || `ریاست محترم ${org.name}`;
  const vars = { org, recipient, period, people: table.people, totalGross: table.totalGross, totalNet: table.totalNet, due: table.due, overdue: table.overdue, bankInfo: settings.bankInfo, store: store.name };
  return {
    org: { id: org.id, name: org.name, commissionBp: org.commissionBp, contractNo: org.contractNo },
    period,
    label: periodLabel(period),
    recipient,
    subject: fillTemplate(org.letterSubject || settings.subject, vars),
    body: fillTemplate(org.letterBody || settings.body, vars),
    closing: fillTemplate(settings.closing, vars),
    ...table,
    settings,
    previous: prev,
  };
}

export interface LetterInput {
  period?: string;
  date?: Date | null;
  recipient?: string;
  subject?: string;
  body?: string;
  closing?: string;
}

const need = (v: string | undefined, label: string, max: number) => {
  const t = (v ?? "").trim();
  if (!t) throw new AccError(`${label} را بنویسید`);
  return t.slice(0, max);
};

export async function createLetter(tx: Tx, orgId: string, input: LetterInput, actor: Actor) {
  const period = input.period ?? "";
  periodRange(period);
  const draft = await letterDraft(tx, orgId, period);
  if (!draft.rows.length) throw new AccError(`برای ${draft.label} قسطی برای کسر نیست`);
  const number = await nextNumber(tx, GLOBAL_SEQ, "org:letter", 1);
  return tx.accOrgLetter.create({
    data: {
      number,
      orgId,
      period,
      date: input.date ?? todayKey(),
      recipient: need(input.recipient ?? draft.recipient, "گیرنده", 300),
      subject: need(input.subject ?? draft.subject, "موضوع", 300),
      body: need(input.body ?? draft.body, "متن نامه", 8000),
      closing: (input.closing ?? draft.closing).trim().slice(0, 1000),
      rows: draft.rows as unknown as Prisma.InputJsonValue,
      totalGross: draft.totalGross,
      totalNet: draft.totalNet,
      overdue: draft.overdue,
      people: draft.people,
      createdByName: actor.name,
    },
  });
}

/** ویرایش متن؛ `refresh` = جدول و جمع‌ها از وضع امروز (متن دست نمی‌خورد) */
export async function updateLetter(tx: Tx, id: string, input: LetterInput & { refresh?: boolean }) {
  const l = await tx.accOrgLetter.findUnique({ where: { id } });
  if (!l) throw new AccError("نامه پیدا نشد", 404);
  if (l.voidedAt) throw new AccError("نامه باطل شده است", 409);
  const data: Prisma.AccOrgLetterUpdateInput = {};
  if (input.recipient !== undefined) data.recipient = need(input.recipient, "گیرنده", 300);
  if (input.subject !== undefined) data.subject = need(input.subject, "موضوع", 300);
  if (input.body !== undefined) data.body = need(input.body, "متن نامه", 8000);
  if (input.closing !== undefined) data.closing = input.closing.trim().slice(0, 1000);
  if (input.date) data.date = input.date;
  if (input.refresh) {
    const t = await letterRows(tx, l.orgId, l.period);
    Object.assign(data, { rows: t.rows as unknown as Prisma.InputJsonValue, totalGross: t.totalGross, totalNet: t.totalNet, overdue: t.overdue, people: t.people });
  }
  return tx.accOrgLetter.update({ where: { id }, data });
}

export async function voidLetter(tx: Tx, id: string) {
  const l = await tx.accOrgLetter.findUnique({ where: { id } });
  if (!l) throw new AccError("نامه پیدا نشد", 404);
  return l.voidedAt ? l : tx.accOrgLetter.update({ where: { id }, data: { voidedAt: new Date() } });
}

/** برای چاپ: نامه + سازمان + سربرگ فروشگاه + امضا */
export async function letterView(db: Db, id: string) {
  const l = await db.accOrgLetter.findUnique({ where: { id }, include: { org: { select: { id: true, name: true, commissionBp: true, contractNo: true } } } });
  if (!l) throw new AccError("نامه پیدا نشد", 404);
  const [settings, store] = await Promise.all([getLetterSettings(db), storeIdentity(db)]);
  return { letter: { ...l, label: periodLabel(l.period), numberText: `${settings.numberPrefix}${faNum(l.number)}` }, settings, store };
}
