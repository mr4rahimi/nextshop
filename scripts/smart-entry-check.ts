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

// ── فاز ۳: پرداخت، چک، هزینه، صورت‌حساب ──
import { balanceBreaks, checkExpenseDraft, checkStatementDraft, emptyExpenseDraft, emptyStatementDraft, expenseTotal, sanitizeStatementDraft } from "@/lib/accounting/smart/draft-docs";
import { statementDate } from "@/lib/accounting/smart/statement";
const pd = { ...rd, ...emptyReceiptDraft("PAYMENT"), partyId: "p", partyName: "پخش", partyMatch: "manual" as const, date: "2026-12-01", amount: "700", trackingCode: "99", treasuryId: "b" };
ok(!checkReceiptDraft(pd, ctxR).some((x) => x.level === "red"), "پرداخت سالم بی قرمز");
ok(sanitizeReceiptDraft({ ...pd, target: "INSTALLMENT" }).target !== "INSTALLMENT", "پرداخت قسط ندارد");
const cd = { ...emptyReceiptDraft("CHEQUE"), partyId: "p", partyName: "علی", partyMatch: "manual" as const, date: "2026-12-01", amount: "700" };
f = checkReceiptDraft(cd, ctxR);
ok(f.some((x) => x.level === "red" && x.msg.includes("سررسید")) && f.some((x) => x.level === "red" && x.msg.includes("شماره")), "چک بی سریال و سررسید قرمز");
f = checkReceiptDraft({ ...cd, cheque: { ...cd.cheque!, serialNo: "123", dueDate: "2027-01-01", sayadId: "123" } }, ctxR);
ok(f.some((x) => x.level === "red" && x.msg.includes("صیادی")), "صیادی کوتاه قرمز");
f = checkReceiptDraft({ ...cd, cheque: { ...cd.cheque!, serialNo: "123", dueDate: "2027-01-01", sayadId: "1234567890123456" } }, ctxR);
ok(!f.some((x) => x.level === "red"), "چک کامل بی قرمز (بی بانک)");
const ctxE = { today: "2026-12-05", vatEnabled: false, treasuries: ctxR.treasuries, accounts: { a1: { name: "آب و برق", ok: true, why: null, needsParty: false }, a2: { name: "بانک", ok: false, why: "سرفصل هزینه نیست", needsParty: false } }, duplicates: [] };
const ed = { ...emptyExpenseDraft(), date: "2026-12-01", treasuryId: "b", printedTotal: "1500", lines: [{ key: "e1", description: "برق", amount: "1500", accountId: "a1", accountName: "آب و برق", suggested: "history" as const }] };
ok(!checkExpenseDraft(ed, ctxE).some((x) => x.level === "red"), "هزینه‌ی سالم بی قرمز");
ok(checkExpenseDraft({ ...ed, lines: [{ ...ed.lines[0], accountId: "a2" }] }, ctxE).some((x) => x.level === "red"), "حساب غیرهزینه قرمز");
ok(checkExpenseDraft({ ...ed, paid: false }, ctxE).some((x) => x.level === "red" && x.field === "party"), "نسیه بی طرف حساب قرمز");
ok(checkExpenseDraft({ ...ed, treasuryId: "c" }, ctxE).some((x) => x.level === "red" && x.field === "treasury"), "کارت از صندوق قرمز");
ok(checkExpenseDraft({ ...ed, printedTotal: "1600" }, ctxE).some((x) => x.level === "red" && x.field === "total"), "اختلاف جمع هزینه قرمز");
ok(expenseTotal({ ...ed, vatAmount: "100" }, true) === 1600n && expenseTotal({ ...ed, vatAmount: "100" }, false) === 1500n, "جمع هزینه با/بی ارزش افزوده");
ok(statementDate("14050910") === "2026-12-01" && statementDate("05/09/10 12:30") === "2026-12-01" && statementDate("1405/09/10") === "2026-12-01", "تاریخ صورت‌حساب");
const ctxS = { today: "2026-12-05", treasuries: ctxR.treasuries, openRecon: null, lastClosed: null, duplicates: [] };
const sd = { ...emptyStatementDraft(), treasuryId: "b", openingBalance: "1000", closingBalance: "1300", rows: [
  { key: "s1", date: "2026-12-01", dateText: null, description: "واریز", refNo: "1", amount: "500", balance: "1500" },
  { key: "s2", date: "2026-12-02", dateText: null, description: "برداشت", refNo: "2", amount: "-200", balance: "1300" },
] };
f = checkStatementDraft(sd, ctxS);
ok(!f.some((x) => x.level === "red") && f.some((x) => x.level === "green"), "صورت‌حساب سالم سبز");
ok(balanceBreaks({ ...sd, rows: [sd.rows[0], { ...sd.rows[1], amount: "-300" }] }).length === 1, "شکست زنجیره‌ی مانده");
ok(checkStatementDraft({ ...sd, closingBalance: "1400" }, ctxS).some((x) => x.level === "red" && x.field === "total"), "مانده‌ی آخر نمی‌خواند قرمز");
ok(checkStatementDraft(sd, { ...ctxS, openRecon: { id: "r", rows: 4, fromDate: "2026-11-01", statementDate: "2026-11-30" } }).some((x) => x.level === "red" && x.field === "recon"), "تطبیق باز با ردیف قرمز");
ok(checkStatementDraft(sd, { ...ctxS, lastClosed: { statementDate: "2026-12-10", closingBalance: "0" } }).some((x) => x.level === "red" && x.field === "recon"), "پیش از تطبیق بسته قرمز");
ok(sanitizeStatementDraft({ rows: [{ amount: "-۲۰۰", date: "2026-12-01" }] }).rows[0].amount === "-200", "پاک‌سازی مبلغ منفی");

// ── ربات بله ──
import { withSenderHint } from "@/lib/accounting/smart/bot";
import { normalizeExtracted } from "@/lib/accounting/smart/read";
import { needsManager as nm } from "@/lib/accounting/smart/settings";
const xb = normalizeExtracted({ kind: "PURCHASE_INVOICE", seller: { name: "کرال", phone: "021-1234" } });
ok(withSenderHint(xb, "PURCHASE_INVOICE", "09121234567")!.seller.phone === "021-1234 09121234567" && xb.seller.phone === "021-1234", "شماره‌ی فرستنده کنار تلفن فروشنده، بی تغییر خروجی خام");
ok(withSenderHint(normalizeExtracted({ kind: "RECEIPT" }), "RECEIPT", "09121234567")!.receipt!.payerMobile === "09121234567", "رسید بی موبایل ← موبایل فرستنده");
ok(nm(normalizeSmartSettings({}), 1n, "BALE") && !nm(normalizeSmartSettings({}), 1n, "PANEL") && !nm(normalizeSmartSettings({ botManager: false }), 1n, "BALE"), "مدرک ربات همیشه تأیید مدیر");

// ── نشانه‌ی بانکی و تأیید مدیر ──
import { bankEvidenceFlag } from "@/lib/accounting/smart/draft-money";
ok(bankEvidenceFlag({ status: "ref", date: "2026-12-05" }, "RECEIPT")?.level === "green" && bankEvidenceFlag({ status: "ref", ticked: true }, "RECEIPT")?.level === "amber", "پیگیری خواند سبز؛ تیک‌خورده زرد");
ok(bankEvidenceFlag({ status: "amount", count: 2 }, "RECEIPT")?.level === "amber" && bankEvidenceFlag({ status: "missing" }, "PAYMENT")?.level === "amber", "فقط مبلغ یا نبود ← زرد، هرگز قرمز یا ثبت خودکار");
ok(bankEvidenceFlag({ status: "ref" }, "CHEQUE") === null && bankEvidenceFlag({ status: "cash" }, "RECEIPT") === null, "چک و نقد نشانه‌ی بانکی ندارند");
ok(nm(normalizeSmartSettings({ approval: "ACCOUNTANT" }), 1n, "PANEL", "RECEIPT") && nm(normalizeSmartSettings({}), 1n, "PANEL", "CHEQUE") && !nm(normalizeSmartSettings({ receiptManager: false }), 1n, "PANEL", "RECEIPT"), "رسید و چک همیشه مدیر (قابل خاموش کردن)");
ok(normalizeSmartSettings({ botManagers: [{ userId: "u", chatId: "1", name: "n" }, { bad: 1 }] }).botManagers.length === 1, "فهرست مدیرهای ربات پاک‌سازی می‌شود");

// ── خواندن دوگانه و کیفیت عکس (فاکتور واقعی: Sonnet فروشنده را خریدار و ۴۳۵۸ را ۴۲۵۸ خواند) ──
import { compareExtracted, crossFlags, lowResPages, qualityFlags, sameName, withSnapshots } from "@/lib/accounting/smart/cross";
import { crossModelOf } from "@/lib/accounting/smart/settings";
const xr = (code: string | null, qty: number, price: string) => ({ code, title: "تیشرت", unit: "عدد", qty, unitPrice: price, total: String(BigInt(price) * BigInt(qty)) });
const xa = normalizeExtracted({ kind: "PURCHASE_INVOICE", currency: "RIAL", seller: { name: "قاسم زاده ساری فردوسی (آقا ابیکا)" }, docNumber: "4258", date: "1405/06/21", total: "5550000000", lines: [xr("564", 21, "15000000"), xr(null, 16, "15000000"), xr("601", 18, "43000000")] });
const xg = normalizeExtracted({ kind: "PURCHASE_INVOICE", currency: "RIAL", seller: { name: "تولیدی کیمیا" }, docNumber: "4358", date: "1405/06/21", total: "5550000000", lines: [xr("563", 21, "15000000"), xr(null, 16, "15000000"), xr("601", 18, "43000000")] });
const cc = compareExtracted(xa, xg, "PURCHASE_INVOICE", false);
const xf = cc.diffs.map((x) => x.field + (x.sub ? ":" + x.sub : "")).sort().join(",");
ok(xf === "docRef,line:code,party", "اختلاف‌ها: فروشنده، شماره، کد ردیف ۱ — " + xf);
ok(cc.compared > 10, "مقدارهای مقایسه‌شده " + cc.compared);
ok(sameName("پوشاک کرال", "کرال") && !sameName("پوشاک گل", "پوشاک کرال") && sameName("فروشگاه علی رضایی", "علی  رضائی".replace("ئ", "ی")), "نام: کلمه‌های عمومی حساب نمی‌شوند");
const xd = { ...emptyPurchaseDraft(), docRef: "4258", lines: [{ ...base, key: "l1", code: "564" }, { ...base, key: "l2" }, { ...base, key: "l3", code: "601" }] };
const xc = withSnapshots({ kind: "PURCHASE_INVOICE", mainModel: "a", model: "b", mainName: "Claude", name: "Gemini", currency: "RIAL", ...cc }, xd);
const f1 = crossFlags(xd, xc);
ok(f1.filter((x) => x.level === "amber").length === 3 && f1.some((x) => x.line === 0 && x.msg.includes("۵۶۳")) && f1.every((x) => x.level !== "red"), "سه هشدار زرد، ردیف ۱ کنار خودش، هرگز قرمز");
const xd2 = { ...xd, docRef: "4358", lines: xd.lines.map((l) => (l.key === "l1" ? { ...l, code: "563" } : l)) };
const f2 = crossFlags(xd2, xc);
ok(f2.filter((x) => x.level === "amber").length === 1 && f2.some((x) => x.field === "party"), "ویرایش بازبین هشدار همان خانه را برمی‌دارد");
ok(crossFlags({ ...emptyReceiptDraft(), kind: "RECEIPT" } as never, xc).length === 0, "نوع عوض شد ← اختلاف‌های فاکتور نمی‌آید");
const xs = compareExtracted(xg, xg, "PURCHASE_INVOICE", true);
ok(xs.diffs.length === 0 && crossFlags(xd, withSnapshots({ ...xc, ...xs }, xd)).some((x) => x.level === "green"), "دو خواندن یکسان ← سبز");
ok(compareExtracted(xa, normalizeExtracted({ kind: "RECEIPT" }), "PURCHASE_INVOICE", true).diffs[0]?.field === "kind", "نوع متفاوت بی آپلودکننده ← فقط اختلاف نوع");
const shifted = normalizeExtracted({ ...xg, lines: [xr("999", 1, "1"), ...xg.lines] });
ok(compareExtracted(xg, shifted, "PURCHASE_INVOICE", false).diffs.map((x) => x.field).join() === "count", "ردیف اضافه ← فقط تعداد ردیف (جفت با کد)");
ok(lowResPages([{ w: 960, h: 1280 }, { w: 1707, h: 1280 }, { w: 0, h: 0 }]).join() === "1" && qualityFlags([{ w: 960, h: 1280 }])[0]?.level === "amber", "عکس ۹۶۰×۱۲۸۰ کم‌وضوح، ۱۷۰۷×۱۲۸۰ نه");
ok(crossModelOf(normalizeSmartSettings({})) === "gemini-3.8-flash" && crossModelOf(normalizeSmartSettings({ model: "gemini-3.8-flash" })) !== "gemini-3.8-flash", "مدل دوم همیشه غیر از اصلی");
