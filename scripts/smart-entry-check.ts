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
