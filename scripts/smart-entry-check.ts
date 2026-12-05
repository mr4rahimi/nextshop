/**
 * آزمون منطق خالص ثبت هوشمند (بی پایگاه داده) — docs/plans/smart-entry.md
 *   npx tsx scripts/smart-entry-check.ts
 */
import "@/lib/load-env";
import { cleanPartyName, parsePrintedDate, similarity, tokens } from "@/lib/accounting/smart/match";
import { draftLines, draftTotals, emptyPurchaseDraft, type DraftLine } from "@/lib/accounting/smart/draft";
import { needsManager, normalizeSmartSettings } from "@/lib/accounting/smart/settings";
const ok = (c: boolean, m: string) => { console.log(c ? "✔" : "✘", m); if (!c) process.exitCode = 1; };
const base: DraftLine = { key: "a", code: null, title: "دستمال", unit: "کارتن", qty: 5, unitPrice: "1000001", discount: "0", printedTotal: "5000005", itemId: "i1", itemTitle: "دستمال", itemCode: "1", itemPackSize: null, itemUnit: "عدد", factor: 12, match: "manual" };
const d = { ...emptyPurchaseDraft(), lines: [base] };
const { lines } = draftLines(d, false);
ok(lines[0].qty === 60, "۵ کارتن × ۱۲ = ۶۰ عدد");
ok(draftTotals(d, false).total === 5000005n, "مبلغ ردیف با ضریب دقیق ماند: " + draftTotals(d, false).total + " فی " + lines[0].unitPrice + " تخفیف " + lines[0].discount);
const d2 = { ...d, lines: [{ ...base, itemPackSize: 12 }] };
const l2 = draftLines(d2, false).lines[0];
ok(l2.packSize === 12 && l2.qty === 60 && l2.unitPrice === 1000001n, "ردیف بسته‌ای وقتی بسته‌ی کالا همان ضریب است");
ok(draftTotals(d2, false).total === 5000005n, "جمع بسته‌ای");
const d3 = { ...d, lines: [{ ...base, factor: 1, qty: 2.5 }] };
ok(draftLines(d3, false).errors.length === 1, "تعداد اعشاری قرمز");
const d4 = { ...emptyPurchaseDraft(), vatTotal: "100000", lines: [{ ...base, factor: 1, qty: 1, unitPrice: "1000000" }] };
ok(draftTotals(d4, false).total === 1100000n, "مالیات بی‌ثبت‌نام ارزش افزوده ← جزء بها (اضافات)");
ok(draftTotals({ ...d4, vatRateBp: 1000 }, true).total === 1100000n, "مالیات با ثبت‌نام ← ردیف‌ها ۱۰٪");
const s = normalizeSmartSettings({ approval: "THRESHOLD", threshold: "10000000" });
ok(!needsManager(s, 9_000_000n) && needsManager(s, 11_000_000n), "سقف مبلغ");
ok(!needsManager(normalizeSmartSettings({}), 10n ** 12n), "پیش‌فرض: تأیید حسابدار کافی");
ok(needsManager(normalizeSmartSettings({ approval: "MANAGER" }), 1n), "همیشه مدیر");
ok(parsePrintedDate("1405/09/10") === "2026-12-01" && parsePrintedDate("05/9/10") === "2026-12-01" && parsePrintedDate("10/09/1405") === "2026-12-01", "تاریخ شمسی");
ok(similarity(tokens("دستگاه برش لیزری 60 وات"), tokens("دستگاه برش لیزری ۶۰ وات")) === 1, "شباهت با رقم فارسی");
ok(cleanPartyName("شرکت پخش کرال شناسه ملی: ۱۰۳۲") === "شرکت پخش کرال", "نام بی برچسب");

// ── فاز ۲: فایل سازمان و رسید ──
import { parsePeriod, sheetsFromText, shiftPeriod } from "@/lib/accounting/smart/org";
const js = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
import { checkOrgDraft, checkReceiptDraft, emptyOrgDraft, emptyReceiptDraft, receiptAllocations, sanitizeOrgDraft, sanitizeReceiptDraft } from "@/lib/accounting/smart/draft-money";
ok(parsePeriod("1405/08") === "1405-08" && parsePeriod("۱۴۰۵-۸") === "1405-08" && parsePeriod("لیست کسور آبان ماه ۱۴۰۵") === "1405-08" && parsePeriod("اسفند 1404") === "1404-12", "ماه اقساط از متن");
ok(parsePeriod("1405/09/10") === "1405-09" && parsePeriod("بی ماه") === null, "ماه از تاریخ کامل / بی ماه");
ok(shiftPeriod("1405-01", -1) === "1404-12" && shiftPeriod("1404-12", 1) === "1405-01", "ماه قبل و بعد");
const sh = sheetsFromText("# Sheet1\nنام | کد پرسنلی | مبلغ\nعلی رضایی | 123 | 500000\n\n# Sheet2\nتنها");
ok(sh.length === 1 && sh[0][1][2] === "500000", "متن اکسل ← برگه");
const ctxO = { today: "2026-12-05", orgs: [{ id: "o", name: "آموزش" }], treasuries: [], periodLabel: "آبان ۱۴۰۵", duplicates: [], people: { a: { name: "علی", toPay: "500000", open: "2000000" }, b: { name: "رضا", toPay: "300000", open: "300000" } } };
const od = { ...emptyOrgDraft(), orgId: "o", orgName: "آموزش", period: "1405-08", date: "2026-12-01", treasuryId: "t", rows: [
  { key: "r1", text: "علی", amount: "500000", partyId: "a", partyName: "علی", by: "code" as const },
  { key: "r2", text: "ناشناس", amount: "100000", partyId: null, partyName: null, by: null },
] };
let f = checkOrgDraft(od, ctxO);
ok(f.some((x) => x.level === "red" && x.line === 1), "فرد ناشناس قرمز");
ok(f.some((x) => x.field === "missing" && x.level === "amber"), "غایب این ماه زرد");
f = checkOrgDraft({ ...od, rows: [od.rows[0], { ...od.rows[1], skip: true }] }, ctxO);
ok(!f.some((x) => x.level === "red"), "ردیف کنارگذاشته قرمز نیست");
f = checkOrgDraft({ ...od, rows: [{ ...od.rows[0], amount: "2500000" }] }, ctxO);
ok(f.some((x) => x.level === "red" && x.msg.includes("مانده")), "بیش از مانده قرمز");
f = checkOrgDraft({ ...od, printedTotal: "600000", rows: [od.rows[0]] }, ctxO);
ok(f.some((x) => x.level === "red" && x.field === "total"), "اختلاف جمع قرمز");
ok(sanitizeOrgDraft({ period: "1405-13", rows: [{ amount: "۱۲۳" }] }).period === null && sanitizeOrgDraft({ rows: [{ amount: "۱۲۳" }] }).rows[0].amount === "123", "پاک‌سازی پیش‌نویس سازمان");
const ctxR = { today: "2026-12-05", treasuries: [{ id: "b", name: "ملت", kind: "BANK", tail: "1234" }, { id: "c", name: "صندوق", kind: "CASH", tail: null }], duplicates: [],
  open: [{ id: "i1", number: 1, date: "2026-11-01", total: "300", open: "300" }, { id: "i2", number: 2, date: "2026-11-02", total: "500", open: "500" }], installments: [] };
const rd = { ...emptyReceiptDraft(), partyId: "p", partyName: "علی", partyMatch: "manual" as const, date: "2026-12-01", amount: "700", trackingCode: "123456", treasuryId: "b" };
ok(!checkReceiptDraft(rd, ctxR).some((x) => x.level === "red"), "رسید سالم بی قرمز");
ok(js(receiptAllocations(rd, ctxR.open)) === js([{ invoiceId: "i1", amount: 300n }, { invoiceId: "i2", amount: 400n }]), "تخصیص قدیمی‌ترین اول");
ok(js(receiptAllocations({ ...rd, invoiceIds: ["i2"] }, ctxR.open)) === js([{ invoiceId: "i2", amount: 500n }]), "تخصیص به فاکتور انتخاب‌شده، زیادی علی‌الحساب");
ok(checkReceiptDraft({ ...rd, treasuryId: "c" }, ctxR).some((x) => x.level === "red" && x.field === "treasury"), "کارت به کارت روی صندوق نقد قرمز");
ok(checkReceiptDraft({ ...rd, target: "INSTALLMENT" }, ctxR).some((x) => x.level === "red" && x.field === "target"), "قسط انتخاب‌نشده قرمز");
ok(sanitizeReceiptDraft({ method: "WALLET", trackingCode: "۱۲۳۴" }).method === "CARD_TRANSFER" && sanitizeReceiptDraft({ trackingCode: "۱۲۳۴" }).trackingCode === "1234", "پاک‌سازی رسید");
