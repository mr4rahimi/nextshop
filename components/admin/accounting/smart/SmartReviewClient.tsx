"use client";

/**
 * بازبینی مدرک ثبت هوشمند — docs/plans/smart-entry.md فاز ۱.
 *
 * عکس مدرک کنار پیش‌نویس فاکتور خرید؛ هر ردیف رنگ اطمینان دارد. کنترل‌ها (`checkDraft`) با هر ویرایش همین‌جا
 * دوباره حساب می‌شوند و سرور هنگام تأیید یک بار دیگر با داده‌ی تازه می‌سنجد. ویرایش‌ها خودکار ذخیره می‌شوند.
 */

import Link from "next/link";
import { crossFlags, type CrossCheck } from "@/lib/accounting/smart/cross";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, CircleAlert, ExternalLink, Loader2, RefreshCw, RotateCcw, Trash2, UserPlus, Wand2, ZoomIn, ZoomOut } from "lucide-react";
import JalaliDatePicker from "@/components/admin/JalaliDatePicker";
import { formatJalali } from "@/lib/club/jalali";
import { faNum, formatAmount } from "@/lib/accounting/money";
import {
  big, checkDraft, draftTotals, hasRed, lineLevel, READY_KINDS, SMART_KIND_LABELS, SMART_STATUS_LABELS,
  type CheckContext, type DraftLine, type Flag, type FlagLevel, type PurchaseDraft, type SmartKind, type SmartStatus,
} from "@/lib/accounting/smart/draft";
import {
  checkOrgDraft, checkReceiptDraft, isMoneyKind, orgTotal,
  type OrgCheckContext, type OrgDraft, type ReceiptCheckContext, type ReceiptDraft,
} from "@/lib/accounting/smart/draft-money";
import {
  checkExpenseDraft, checkStatementDraft, expenseTotal,
  type ExpenseCheckContext, type ExpenseDraft, type StatementCheckContext, type StatementDraft,
} from "@/lib/accounting/smart/draft-docs";
import type { SmartApproval } from "@/lib/accounting/smart/settings";
import { OrgForm, ReceiptForm } from "./SmartMoneyForms";
import { ExpenseForm, StatementForm } from "./SmartDocForms";
import AmountInput from "../AmountInput";
import AccountPicker, { type AccountOption } from "../AccountPicker";
import PartyPicker, { type PartyOption } from "../PartyPicker";
import ProductPicker, { type ProductOption } from "../ProductPicker";
import { api, Badge, btn, Card, ErrorText, inputCls, Money, PageHeader, Sheet } from "../ui";
import { STATUS_TONE } from "./SmartInboxClient";

interface Doc {
  id: string;
  number: number;
  kind: SmartKind | null;
  status: SmartStatus;
  title: string;
  note: string | null;
  error: string | null;
  rejectNote: string | null;
  extracted: { summary?: string | null; warnings?: string[]; total?: string | null; docNumber?: string | null; seller?: { name?: string | null } } | null;
  aiModel: string | null;
  aiCostUsd: number | null;
  aiMs: number | null;
  createdByName: string;
  createdAt: string;
  submittedByName: string | null;
  submittedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  resultId: string | null;
  log: { at: string; by: string; action: string; detail?: string }[] | null;
  source: string;
  senderPhone: string | null;
  senderName: string | null;
  needsPages: boolean;
}
type AnyDraft = PurchaseDraft | OrgDraft | ReceiptDraft | ExpenseDraft | StatementDraft;
type AnyCtx = CheckContext | OrgCheckContext | ReceiptCheckContext | ExpenseCheckContext | StatementCheckContext;
interface View {
  doc: Doc;
  pages: { url: string; w: number; h: number }[];
  files: { id: string; fileName: string; url: string; image: boolean }[];
  draft: AnyDraft | null;
  ctx: AnyCtx | null;
  flags: Flag[];
  /** هشدارهایی که مرورگر حساب نمی‌کند (ربات، کیفیت عکس) */
  extraFlags: Flag[];
  cross: CrossCheck | null;
  result: { id: string; number: number | null; total: string; status: string; kind: "invoice" | "money" | "recon"; label: string; href: string } | null;
  links: { label: string; href: string }[];
  next: { id: string; number: number; status: SmartStatus } | null;
  settings: { approval: SmartApproval; threshold: string; aiEnabled: boolean; botManager: boolean; receiptManager: boolean };
  periods?: { value: string; label: string }[];
  postPermLabel: string | null;
  needsManager: boolean;
  can: { edit: boolean; post: boolean; approve: boolean; selfApprove: boolean; createParty: boolean; createItem: boolean };
}
interface Warehouse {
  id: string;
  name: string;
  isDefault: boolean;
}

const LEVEL_CLS: Record<FlagLevel, string> = {
  red: "border-r-red-500 bg-red-50/60 dark:bg-red-500/5",
  amber: "border-r-amber-400 bg-amber-50/50 dark:bg-amber-500/5",
  green: "border-r-emerald-500",
};
const MATCH_LABEL: Record<NonNullable<DraftLine["match"]>, { label: string; tone: "green" | "amber" | "blue" }> = {
  memory: { label: "از خریدهای قبلی همین فروشنده", tone: "green" },
  code: { label: "کد دقیق", tone: "green" },
  fuzzy: { label: "شباهت نام", tone: "amber" },
  manual: { label: "انتخاب شما", tone: "blue" },
  new: { label: "کالای تازه", tone: "blue" },
};

export default function SmartReviewClient({ id }: { id: string }) {
  const [v, setV] = useState<View | null>(null);
  const [anyDraft, setDraft] = useState<AnyDraft | null>(null);
  const [anyCtx, setCtx] = useState<AnyCtx | null>(null);
  // فاکتور خرید: همان فرم فاز ۱
  const draft = anyDraft?.kind === "PURCHASE_INVOICE" ? (anyDraft as PurchaseDraft) : null;
  const money = anyDraft && isMoneyKind(anyDraft.kind) ? (anyDraft as ReceiptDraft) : null;
  const ctx = draft ? (anyCtx as CheckContext | null) : null;
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, setSaving] = useState<"idle" | "dirty" | "saving" | "saved">("idle");
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [ask, setAsk] = useState<null | "discard" | "return">(null);
  const [reason, setReason] = useState("");
  const dirty = useRef(false);

  const apply = useCallback((nv: View, keepDraft = false) => {
    setV(nv);
    setCtx(nv.ctx);
    if (!keepDraft) setDraft(nv.draft);
  }, []);

  const load = useCallback(async () => {
    try {
      apply(await api<View>(`/api/admin/accounting/smart/${id}`), dirty.current);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id, apply]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (v?.can.post) api<{ warehouses: Warehouse[] }>("/api/admin/accounting/invoices/form").then((c) => setWarehouses(c.warehouses)).catch(() => {});
  }, [v?.can.post]);

  // در حال خواندن ← هر چند ثانیه
  const reading = v?.doc.status === "QUEUED" || v?.doc.status === "READING";
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [reading, load]);

  // ذخیره‌ی خودکار
  useEffect(() => {
    if (!anyDraft || saving !== "dirty") return;
    const t = setTimeout(async () => {
      setSaving("saving");
      try {
        const nv = await api<View>(`/api/admin/accounting/smart/${id}`, { method: "PATCH", json: { draft: anyDraft } });
        dirty.current = false;
        setV(nv);
        setCtx(nv.ctx);
        setSaving("saved");
      } catch (e) {
        setError((e as Error).message);
        setSaving("dirty");
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [anyDraft, saving, id]);

  const editable = !!v?.can.edit && !!anyDraft;
  const patch = (fn: (d: PurchaseDraft) => PurchaseDraft) => {
    if (!editable) return;
    setDraft((d) => (d?.kind === "PURCHASE_INVOICE" ? fn(d as PurchaseDraft) : d));
    dirty.current = true;
    setSaving("dirty");
  };
  /** فایل سازمان و رسید: کل پیش‌نویس */
  const replace = (d: AnyDraft) => {
    if (!editable) return;
    setDraft(d);
    dirty.current = true;
    setSaving("dirty");
  };
  const patchLine = (i: number, p: Partial<DraftLine>) => patch((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) }));

  const flags = useMemo(() => {
    if (!anyDraft || !anyCtx) return v?.flags ?? [];
    const live = (() => {
      if (anyDraft.kind === "ORG_PAYMENTS") return checkOrgDraft(anyDraft, anyCtx as OrgCheckContext);
      if (isMoneyKind(anyDraft.kind)) return checkReceiptDraft(anyDraft as ReceiptDraft, anyCtx as ReceiptCheckContext);
      if (anyDraft.kind === "EXPENSE") return checkExpenseDraft(anyDraft, anyCtx as ExpenseCheckContext);
      if (anyDraft.kind === "BANK_STATEMENT") return checkStatementDraft(anyDraft, anyCtx as StatementCheckContext);
      return checkDraft(anyDraft as PurchaseDraft, anyCtx as CheckContext);
    })();
    return [...live, ...crossFlags(anyDraft, v?.cross), ...(v?.extraFlags ?? [])];
  }, [anyDraft, anyCtx, v?.flags, v?.cross, v?.extraFlags]);
  const totals = useMemo(() => (draft && ctx ? draftTotals(draft, ctx.vatEnabled) : null), [draft, ctx]);
  const liveTotal = anyDraft?.kind === "ORG_PAYMENTS"
    ? orgTotal(anyDraft)
    : money
      ? big(money.amount)
      : anyDraft?.kind === "EXPENSE"
        ? expenseTotal(anyDraft, (anyCtx as ExpenseCheckContext | null)?.vatEnabled ?? false)
        : anyDraft?.kind === "BANK_STATEMENT"
          ? 0n
          : totals?.total ?? null;
  const red = hasRed(flags);
  const manager = useMemo(() => {
    // همان needsManager سرور، با جمع زنده‌ی فرم — کسی که خودش تأییدکننده است مستقیم ثبت می‌کند
    if (!v || liveTotal === null || v.can.selfApprove) return false;
    if (v.doc.source === "BALE" && v.settings.botManager) return true;
    if (v.settings.receiptManager && (anyDraft?.kind === "RECEIPT" || anyDraft?.kind === "CHEQUE")) return true;
    if (v.settings.approval === "ACCOUNTANT") return false;
    return v.settings.approval === "MANAGER" || liveTotal > big(v.settings.threshold);
  }, [v, liveTotal, anyDraft?.kind]);
  const KIND_ACT: Record<string, string> = {
    PURCHASE_INVOICE: "فاکتور خرید", ORG_PAYMENTS: "دریافت از سازمان", RECEIPT: "دریافت", PAYMENT: "پرداخت", CHEQUE: "چک دریافتی", EXPENSE: "هزینه", BANK_STATEMENT: "صورت‌حساب در تطبیق بانکی",
  };
  const kindLabel = KIND_ACT[anyDraft?.kind ?? ""] ?? "سند";

  async function act(action: string, extra: Record<string, unknown> = {}, label = action) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ view: View; status?: string; label?: string }>(`/api/admin/accounting/smart/${id}`, { method: "POST", json: { action, ...extra } });
      dirty.current = false;
      setSaving("idle");
      apply(r.view);
      if (r.status === "POSTED") setNotice(`${r.label ?? "سند"} ثبت شد.`);
      if (r.status === "AWAITING") setNotice("تأیید شما ثبت شد و مدرک برای تأیید مدیر فرستاده شد.");
      return r;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }

  function toggleCurrency() {
    patch((d) => {
      const toRial = d.currency === "TOMAN";
      // تومان ← ریال روی کاغذ: مبلغ‌ها ÷ ۱۰؛ برعکس × ۱۰
      const conv = (s: string | null) => (s === null ? null : toRial ? ((big(s) * 2n + 10n) / 20n).toString() : (big(s) * 10n).toString());
      return {
        ...d,
        currency: toRial ? "RIAL" : "TOMAN",
        invoiceDiscount: conv(d.invoiceDiscount)!,
        additions: conv(d.additions)!,
        vatTotal: conv(d.vatTotal)!,
        printedTotal: conv(d.printedTotal),
        lines: d.lines.map((l) => ({ ...l, unitPrice: conv(l.unitPrice)!, discount: conv(l.discount)!, printedTotal: conv(l.printedTotal) })),
      };
    });
  }

  function pickItem(i: number, p: ProductOption, how: DraftLine["match"] = "manual") {
    setCtx((c) => (c && "items" in c ? { ...c, items: { ...c.items, [p.id]: { title: p.title, packSize: p.packSize ?? null, isActive: true, hasSerial: !!p.hasSerial } } } : c));
    const unit = draft?.lines[i]?.unit;
    const factor = unit && p.packUnit && p.packSize && unit.trim() === p.packUnit.trim() ? p.packSize : 1;
    patchLine(i, { itemId: p.id, itemTitle: p.title, itemCode: p.sku, itemPackSize: p.packSize ?? null, itemUnit: p.unit ?? null, factor, match: how, accountId: null, accountName: null, lastPrice: p.price && p.price !== "0" ? p.price : null });
  }

  if (error && !v) return <ErrorText>{error}</ErrorText>;
  if (!v) return <div className="py-20 text-center text-gray-400"><Loader2 className="w-6 h-6 animate-spin mx-auto" /></div>;
  const d = v.doc;

  return (
    <div>
      <PageHeader
        back={{ href: "/admin/accounting/smart", label: "ثبت هوشمند" }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            مدرک {faNum(d.number)}
            <Badge tone={STATUS_TONE[d.status]}>{SMART_STATUS_LABELS[d.status]}</Badge>
            {d.kind && <Badge>{SMART_KIND_LABELS[d.kind]}</Badge>}
          </span>
        }
        help="accountingSmart"
        desc={
          d.source === "BALE"
            ? `${d.title} — از ربات بله: ${[d.senderName, d.senderPhone ?? "شماره نداده"].filter(Boolean).join("، ")}، ${formatJalali(new Date(d.createdAt))}`
            : `${d.title} — آپلود ${d.createdByName}، ${formatJalali(new Date(d.createdAt))}`
        }
      />

      {notice && <p className="mb-3 text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-500/10 rounded-xl px-3 py-2">{notice}</p>}
      {(v.links.length > 0 || (v.next && (d.status === "POSTED" || d.status === "DISCARDED" || d.status === "AWAITING"))) && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {v.links.map((l) => (
            <Link key={l.href} href={l.href} className={btn.small}>
              <ExternalLink className="w-3.5 h-3.5" /> {l.label}
            </Link>
          ))}
          {v.next && (d.status === "POSTED" || d.status === "DISCARDED" || d.status === "AWAITING") && (
            <Link href={`/admin/accounting/smart/${v.next.id}`} className={`${btn.small} mr-auto`}>
              مدرک بعدی ({faNum(v.next.number)}، {SMART_STATUS_LABELS[v.next.status]}) ←
            </Link>
          )}
        </div>
      )}
      {error && <div className="mb-3"><ErrorText>{error}</ErrorText></div>}
      {d.rejectNote && (d.status === "READY" || d.status === "DISCARDED") && (
        <p className="mb-3 text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-500/10 rounded-xl px-3 py-2">
          {d.status === "READY" ? "برگشت از مدیر: " : "دلیل کنار گذاشتن: "}
          {d.rejectNote}
        </p>
      )}

      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-4 items-start">
        {/* ── عکس مدرک ── */}
        <Card className="p-3 lg:sticky lg:top-4">
          {v.pages.length ? (
            <>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex gap-1 overflow-x-auto">
                  {v.pages.map((_, i) => (
                    <button key={i} type="button" onClick={() => setPage(i)} className={`px-2.5 py-1 rounded-lg text-xs font-bold ${i === page ? "bg-gray-900 text-white dark:bg-white dark:text-gray-900" : "bg-gray-100 dark:bg-white/5 text-gray-500"}`}>
                      صفحه {faNum(i + 1)}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1">
                  <button type="button" className={btn.small} onClick={() => setZoom((z) => Math.max(1, z - 0.5))} aria-label="کوچک‌تر"><ZoomOut className="w-3.5 h-3.5" /></button>
                  <button type="button" className={btn.small} onClick={() => setZoom((z) => Math.min(4, z + 0.5))} aria-label="بزرگ‌تر"><ZoomIn className="w-3.5 h-3.5" /></button>
                </div>
              </div>
              <div className="overflow-auto max-h-[75vh] rounded-xl bg-gray-50 dark:bg-white/5" dir="ltr">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={v.pages[page]?.url}
                  alt={`صفحه ${page + 1}`}
                  style={{ width: `${zoom * 100}%`, maxWidth: "none" }}
                  className="block cursor-zoom-in"
                  onClick={() => setZoom((z) => (z >= 2.5 ? 1 : z + 1))}
                />
              </div>
            </>
          ) : (
            <p className="text-xs text-gray-400 py-8 text-center">عکسی از این مدرک نیست (فایل اکسل)</p>
          )}
          {!!v.files.length && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {v.files.map((f) => (
                <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className={btn.small}>
                  <ExternalLink className="w-3 h-3" /> {f.fileName}
                </a>
              ))}
            </div>
          )}
          {d.extracted?.summary && <p className="mt-3 text-[11px] text-gray-500 leading-5">خلاصه‌ی خواننده: {d.extracted.summary}</p>}
          {d.extracted?.warnings && d.extracted.warnings.length > 0 && (
            <div className="mt-3 text-[11px] text-amber-700 dark:text-amber-400 space-y-1">
              <p className="font-bold">یادداشت‌های خواننده:</p>
              {d.extracted.warnings.map((w, i) => <p key={i}>• {w}</p>)}
            </div>
          )}
          {d.aiModel && (
            <p className="mt-2 text-[10px] text-gray-400">
              خوانده با {d.aiModel}
              {d.aiMs ? ` در ${faNum(Math.round(d.aiMs / 1000))} ثانیه` : ""}
              {d.aiCostUsd ? ` — حدود ${faNum(d.aiCostUsd.toFixed(3))} دلار` : ""}
            </p>
          )}
        </Card>

        {/* ── فرم ── */}
        <div className="space-y-4 min-w-0">
          {(d.status === "QUEUED" || d.status === "READING") && (
            <Card className="p-8 text-center">
              <Loader2 className="w-7 h-7 animate-spin mx-auto text-blue-500" />
              <p className="text-sm font-bold mt-3">در حال خواندن مدرک…</p>
              <p className="text-xs text-gray-500 mt-1">معمولاً ۱۰ تا ۴۰ ثانیه. می‌توانید به صف برگردید و مدرک بعدی را بفرستید.</p>
            </Card>
          )}

          {d.status === "FAILED" && (
            <Card className="p-5">
              <p className="text-sm font-bold text-red-600 flex items-center gap-1.5"><CircleAlert className="w-4 h-4" /> خوانده نشد</p>
              <p className="text-xs text-gray-600 dark:text-gray-300 mt-2">{d.error}</p>
              <div className="flex flex-wrap gap-2 mt-4">
                <button className={btn.primary} disabled={!!busy} onClick={() => act("reread")}><RefreshCw className="w-4 h-4" /> دوباره بخوان</button>
                <KindButtons busy={!!busy} prefix="پر کردن دستی " onPick={(k) => act("kind", { kind: k })} />
                <button className={btn.danger} disabled={!!busy} onClick={() => setAsk("discard")}><Trash2 className="w-4 h-4" /> کنار گذاشتن</button>
              </div>
            </Card>
          )}

          {d.status === "READY" && d.kind && !READY_KINDS.includes(d.kind) && (
            <Card className="p-5">
              <p className="text-sm font-bold">این مدرک «{SMART_KIND_LABELS[d.kind]}» تشخیص داده شد</p>
              {d.extracted?.summary && <p className="text-xs text-gray-600 dark:text-gray-300 mt-2">{d.extracted.summary}</p>}
              {d.extracted?.total && <p className="text-xs mt-1">مبلغ روی مدرک: {formatAmount(d.extracted.total)}</p>}
              <p className="text-xs text-gray-500 mt-3 leading-6">ثبت خودکار این نوع مدرک در مرحله‌ی بعد اضافه می‌شود. اگر یکی از نوع‌های زیر است، نوع را عوض کنید.</p>
              <div className="flex flex-wrap gap-2 mt-4">
                <KindButtons busy={!!busy} prefix="این " suffix=" است" onPick={(k) => act("kind", { kind: k })} />
                <button className={btn.danger} disabled={!!busy} onClick={() => setAsk("discard")}><Trash2 className="w-4 h-4" /> کنار گذاشتن</button>
              </div>
            </Card>
          )}

          {d.status === "DISCARDED" && (
            <Card className="p-5">
              <p className="text-sm font-bold text-gray-600">این مدرک کنار گذاشته شده است.</p>
              <button className={`${btn.soft} mt-3`} disabled={!!busy} onClick={() => act("restore")}><RotateCcw className="w-4 h-4" /> برگرداندن</button>
            </Card>
          )}

          {d.status === "POSTED" && v.result && (
            <Card className="p-5 border-emerald-200">
              <p className="text-sm font-bold text-emerald-700 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> ثبت شد</p>
              <p className="text-xs text-gray-600 dark:text-gray-300 mt-2">
                {v.result.label}{v.result.kind === "recon" ? "" : ` به مبلغ ${formatAmount(v.result.total)} تومان`} — تأیید {d.approvedByName}
                {d.approvedAt ? `، ${formatJalali(new Date(d.approvedAt))}` : ""}
              </p>
              <div className="flex flex-wrap gap-2 mt-3">
                <Link href={v.result.href} className={btn.primary}>دیدن {v.result.label}</Link>
                {v.next && <Link href={`/admin/accounting/smart/${v.next.id}`} className={btn.soft}>مدرک بعدی ←</Link>}
              </div>
            </Card>
          )}

          {d.status === "AWAITING" && (
            <Card className="p-5 border-blue-200">
              <p className="text-sm font-bold text-blue-700">منتظر تأیید مدیر</p>
              <p className="text-xs text-gray-600 dark:text-gray-300 mt-1">
                {d.submittedByName} بازبینی و تأیید کرد{d.submittedAt ? ` (${formatJalali(new Date(d.submittedAt))})` : ""}.
              </p>
              {v.can.approve ? (
                <div className="flex flex-wrap gap-2 mt-4">
                  <button className={btn.primary} disabled={!!busy || red} onClick={() => act("approve", {}, "approve")}>
                    {busy === "approve" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} تأیید و ثبت {kindLabel}
                  </button>
                  <button className={btn.soft} disabled={!!busy} onClick={() => setAsk("return")}><RotateCcw className="w-4 h-4" /> برگرداندن به حسابدار</button>
                </div>
              ) : (
                <p className="text-[11px] text-gray-400 mt-2">کسی که مجوز «تأیید نفر دوم» دارد این مدرک را در همین صفحه یا «در انتظار تأیید» می‌بیند.</p>
              )}
            </Card>
          )}

          {draft && d.kind === "PURCHASE_INVOICE" && d.status !== "QUEUED" && d.status !== "READING" && (
            <>
              <Flags flags={flags} />

              {/* ── فروشنده ── */}
              <Card className="p-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-sm font-black">فروشنده</h2>
                  {draft.partyMatch && <Badge tone={draft.partyMatch === "name" ? "amber" : "green"}>{{ id: "شناسه‌ی ملی/اقتصادی", phone: "تلفن", name: "شباهت نام", manual: "انتخاب شما", new: "شخص تازه" }[draft.partyMatch]}</Badge>}
                </div>
                {(draft.printed.name || draft.printed.nationalId || draft.printed.phone) && (
                  <p className="text-[11px] text-gray-500 mb-2 leading-5">
                    روی فاکتور: {[draft.printed.name, draft.printed.nationalId && `شناسه ${draft.printed.nationalId}`, draft.printed.economicCode && `کد اقتصادی ${draft.printed.economicCode}`, draft.printed.phone && `تلفن ${draft.printed.phone}`].filter(Boolean).join(" · ")}
                  </p>
                )}
                {editable ? (
                  <PartyPicker
                    value={draft.partyId ? { id: draft.partyId, code: 0, name: draft.partyName ?? "", mobile: null } : null}
                    onChange={(p: PartyOption | null) => patch((x) => ({ ...x, partyId: p?.id ?? null, partyName: p?.name ?? null, partyMatch: p ? "manual" : null }))}
                    role="supplier"
                    otherRoles
                    canCreate={v.can.createParty}
                  />
                ) : (
                  <p className="text-sm font-bold">{draft.partyName ?? "—"}</p>
                )}
                {editable && !draft.partyId && !!draft.partyCandidates?.length && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {draft.partyCandidates.map((c) => (
                      <button key={c.id} type="button" className={btn.small} onClick={() => patch((x) => ({ ...x, partyId: c.id, partyName: c.name, partyMatch: "manual" }))}>
                        {c.name} <span className="text-gray-400">(کد {faNum(c.code)}، {c.why})</span>
                      </button>
                    ))}
                  </div>
                )}
                {editable && !draft.partyId && draft.printed.name && v.can.createParty && (
                  <button type="button" className={`${btn.small} mt-2`} disabled={!!busy} onClick={() => act("createParty", { draft }, "party")}>
                    <UserPlus className="w-3.5 h-3.5" /> ساخت «{draft.printed.name}» با اطلاعات فاکتور
                  </button>
                )}

                <div className="grid sm:grid-cols-3 gap-3 mt-4">
                  <label className="block">
                    <span className="text-xs font-bold text-gray-500">شماره‌ی فاکتور فروشنده</span>
                    <input className={`${inputCls} mt-1`} value={draft.docRef ?? ""} disabled={!editable} onChange={(e) => patch((x) => ({ ...x, docRef: e.target.value || null }))} />
                  </label>
                  <div>
                    <span className="text-xs font-bold text-gray-500">تاریخ فاکتور {draft.dateText && <span className="font-normal text-gray-400">(روی کاغذ {draft.dateText})</span>}</span>
                    <div className="mt-1"><JalaliDatePicker value={draft.date ?? ""} disabled={!editable} onChange={(val) => patch((x) => ({ ...x, date: val || null }))} /></div>
                  </div>
                  <div>
                    <span className="text-xs font-bold text-gray-500">سررسید پرداخت</span>
                    <div className="mt-1"><JalaliDatePicker value={draft.dueDate ?? ""} disabled={!editable} onChange={(val) => patch((x) => ({ ...x, dueDate: val || null }))} /></div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 mt-3">
                  {warehouses.length > 1 && (
                    <label className="flex items-center gap-2 text-xs font-bold text-gray-500">
                      انبار
                      <select className={`${inputCls} !w-auto !py-1.5`} disabled={!editable} value={draft.warehouseId ?? ""} onChange={(e) => patch((x) => ({ ...x, warehouseId: e.target.value || null }))}>
                        <option value="">پیش‌فرض</option>
                        {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    </label>
                  )}
                  <span className="text-xs text-gray-500">
                    مبلغ‌های روی کاغذ: <b>{draft.currency === "RIAL" ? "ریال" : "تومان"}</b> (اینجا همه تومان)
                  </span>
                  {editable && <button type="button" className={btn.small} onClick={toggleCurrency}>{draft.currency === "RIAL" ? "کاغذ تومان بود" : "کاغذ ریال بود (÷ ۱۰)"}</button>}
                </div>
              </Card>

              {/* ── ردیف‌ها ── */}
              <Card className="p-0 overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
                  <h2 className="text-sm font-black">اقلام ({faNum(draft.lines.filter((l) => !l.skip).length)})</h2>
                  {editable && (
                    <div className="flex gap-1.5">
                      <button type="button" className={btn.small} disabled={!!busy} onClick={() => act("rematch", { draft }, "rematch")} title="فروشنده و ردیف‌هایی که دستی انتخاب نشده‌اند دوباره تطبیق داده شوند">
                        <Wand2 className="w-3.5 h-3.5" /> تطبیق دوباره
                      </button>
                      <button
                        type="button"
                        className={btn.small}
                        onClick={() => patch((x) => ({ ...x, lines: [...x.lines, { key: `m${Date.now()}`, code: null, title: "", unit: null, qty: 1, unitPrice: "0", discount: "0", printedTotal: null, itemId: null, itemTitle: null, itemCode: null, itemPackSize: null, itemUnit: null, factor: 1, match: null }] }))}
                      >
                        + ردیف
                      </button>
                    </div>
                  )}
                </div>
                <div className="divide-y divide-gray-100 dark:divide-white/5">
                  {draft.lines.map((l, i) => (
                    <LineRow
                      key={l.key}
                      i={i}
                      l={l}
                      level={lineLevel(flags, i, l)}
                      flags={flags.filter((f) => f.line === i)}
                      editable={editable}
                      partyId={draft.partyId}
                      allowCreate={v.can.createItem}
                      onChange={(p) => patchLine(i, p)}
                      onPick={(p) => pickItem(i, p)}
                      onRemove={() => patch((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}
                    />
                  ))}
                </div>
              </Card>

              {/* ── جمع ── */}
              <Card className="p-4">
                <div className="grid sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-xs font-bold text-gray-500">تخفیف کل فاکتور</span>
                    <AmountInput className="mt-1" compact value={draft.invoiceDiscount} disabled={!editable} onChange={(val) => patch((x) => ({ ...x, invoiceDiscount: val || "0" }))} />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-gray-500">کرایه و اضافات {draft.additionsTitle ? `(${draft.additionsTitle})` : ""}</span>
                    <AmountInput className="mt-1" compact value={draft.additions} disabled={!editable} onChange={(val) => patch((x) => ({ ...x, additions: val || "0" }))} />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-gray-500">ارزش افزوده‌ی روی فاکتور</span>
                    <AmountInput className="mt-1" compact value={draft.vatTotal} disabled={!editable} onChange={(val) => patch((x) => ({ ...x, vatTotal: val || "0" }))} />
                    <span className="text-[10px] text-gray-400">
                      {ctx?.vatEnabled ? `روی ردیف‌ها با نرخ ${faNum(draft.vatRateBp / 100)}٪ حساب می‌شود` : "کسب‌وکار مشمول ارزش افزوده نیست؛ مالیات جزء بهای کالا می‌شود"}
                    </span>
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-gray-500">جمع کل روی فاکتور</span>
                    <AmountInput className="mt-1" compact value={draft.printedTotal ?? ""} disabled={!editable} onChange={(val) => patch((x) => ({ ...x, printedTotal: val || null }))} />
                  </label>
                </div>
                {ctx?.vatEnabled && editable && (
                  <label className="flex items-center gap-2 text-xs font-bold text-gray-500 mt-3">
                    نرخ مالیات ردیف‌ها (٪)
                    <input
                      className={`${inputCls} !w-20 !py-1.5`}
                      inputMode="decimal"
                      value={String(draft.vatRateBp / 100)}
                      onChange={(e) => {
                        const n = Number(e.target.value.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))));
                        if (Number.isFinite(n) && n >= 0 && n <= 100) patch((x) => ({ ...x, vatRateBp: Math.round(n * 100) }));
                      }}
                    />
                  </label>
                )}
                {totals && (
                  <div className="mt-4 rounded-xl bg-gray-50 dark:bg-white/5 p-3 text-xs space-y-1.5">
                    <Row label="جمع ردیف‌ها" value={totals.subtotal} />
                    {totals.discount > 0n && <Row label="تخفیف" value={totals.discount} />}
                    {totals.additions > 0n && <Row label={ctx?.vatEnabled ? "کرایه و اضافات" : "کرایه، اضافات و مالیات (روی بهای کالا)"} value={totals.additions} />}
                    {totals.vat > 0n && <Row label="ارزش افزوده" value={totals.vat} />}
                    <div className="flex justify-between font-black text-sm pt-1.5 border-t border-gray-200 dark:border-white/10">
                      <span>جمع فاکتور خرید</span>
                      <Money value={totals.total.toString()} tone={draft.printedTotal && totals.total.toString() === draft.printedTotal ? "green" : undefined} />
                    </div>
                  </div>
                )}
                <label className="block mt-3">
                  <span className="text-xs font-bold text-gray-500">شرح فاکتور</span>
                  <input className={`${inputCls} mt-1`} value={draft.note ?? ""} disabled={!editable} onChange={(e) => patch((x) => ({ ...x, note: e.target.value || null }))} />
                </label>
              </Card>

            </>
          )}

          {anyDraft?.kind === "ORG_PAYMENTS" && anyCtx && d.status !== "QUEUED" && d.status !== "READING" && (
            <>
              <Flags flags={flags} />
              <OrgForm
                d={anyDraft}
                ctx={anyCtx as OrgCheckContext}
                flags={flags}
                periods={v.periods ?? []}
                editable={editable}
                busy={!!busy}
                onChange={replace}
                onRematch={(nd) => void act("rematch", { draft: nd }, "rematch")}
              />
            </>
          )}

          {money && anyCtx && d.status !== "QUEUED" && d.status !== "READING" && (
            <>
              <Flags flags={flags} />
              <ReceiptForm
                d={money}
                ctx={anyCtx as ReceiptCheckContext}
                editable={editable}
                busy={!!busy}
                canCreateParty={v.can.createParty}
                onChange={replace}
                onRematch={(nd) => void act("rematch", { draft: nd }, "rematch")}
              />
            </>
          )}

          {anyDraft?.kind === "EXPENSE" && anyCtx && d.status !== "QUEUED" && d.status !== "READING" && (
            <>
              <Flags flags={flags} />
              <ExpenseForm
                d={anyDraft}
                ctx={anyCtx as ExpenseCheckContext}
                flags={flags}
                editable={editable}
                busy={!!busy}
                canCreateParty={v.can.createParty}
                onChange={replace}
                onRematch={(nd) => void act("rematch", { draft: nd }, "rematch")}
              />
            </>
          )}

          {anyDraft?.kind === "BANK_STATEMENT" && anyCtx && d.status !== "QUEUED" && d.status !== "READING" && (
            <>
              <Flags flags={flags} />
              <StatementForm
                d={anyDraft}
                ctx={anyCtx as StatementCheckContext}
                flags={flags}
                editable={editable}
                busy={!!busy}
                onChange={replace}
                onRematch={(nd) => void act("rematch", { draft: nd }, "rematch")}
              />
            </>
          )}

          {anyDraft && d.status === "READY" && (
            <>
              {editable && (
                <label className="flex items-center gap-2 text-xs font-bold text-gray-500">
                  نوع مدرک
                  <select
                    className={`${inputCls} !w-auto !py-1.5`}
                    value={d.kind ?? ""}
                    disabled={!!busy}
                    onChange={(e) => {
                      const k = e.target.value;
                      const msg = k === "AUTO" ? "نوع مدرک خودکار تشخیص داده و پیش‌نویس از نو ساخته شود؟" : "با عوض کردن نوع، پیش‌نویس از نو ساخته می‌شود. ادامه می‌دهید؟";
                      if (confirm(msg)) void act("kind", { kind: k });
                    }}
                  >
                    <option value="AUTO">خودکار تشخیص بده</option>
                    {READY_KINDS.map((k) => <option key={k} value={k}>{SMART_KIND_LABELS[k]}</option>)}
                  </select>
                </label>
              )}
                <Card className="p-4">
                  {!v.can.post && <p className="text-xs text-amber-700 mb-3">ثبت {kindLabel} مجوز «{v.postPermLabel}» می‌خواهد؛ پیش‌نویس را آماده کنید تا کسی که این مجوز را دارد تأیید کند.</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    <button className={btn.primary} disabled={!!busy || red || !v.can.post} onClick={() => act("submit", { draft: anyDraft }, "submit")}>
                      {busy === "submit" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      {manager ? "تأیید و فرستادن برای مدیر" : `تأیید و ثبت ${kindLabel}`}
                    </button>
                    <button className={btn.soft} disabled={!!busy} onClick={() => { if (confirm("پیش‌نویس فعلی پاک و مدرک دوباره خوانده شود؟")) void act("reread"); }}>
                      <RefreshCw className="w-4 h-4" /> خواندن دوباره
                    </button>
                    <button className={btn.danger} disabled={!!busy} onClick={() => setAsk("discard")}><Trash2 className="w-4 h-4" /> کنار گذاشتن</button>
                    <span className="text-[11px] text-gray-400 mr-auto">
                      {saving === "saving" ? "در حال ذخیره…" : saving === "dirty" ? "ذخیره نشده" : saving === "saved" ? "ذخیره شد" : ""}
                    </span>
                  </div>
                  {red && <p className="text-[11px] text-red-600 mt-2">تا موارد قرمز درست نشده‌اند تأیید بسته است.</p>}
                </Card>
            </>
          )}

          {!!d.log?.length && (
            <Card className="p-4">
              <h2 className="text-sm font-black mb-2">سابقه</h2>
              <ul className="space-y-1 text-[11px] text-gray-500">
                {[...d.log].reverse().map((e, i) => (
                  <li key={i}>
                    {formatJalali(new Date(e.at))} {new Date(e.at).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tehran" })} — <b className="text-gray-700 dark:text-gray-300">{e.by}</b>: {e.action}
                    {e.detail ? ` (${e.detail})` : ""}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <Sheet
        open={!!ask}
        onClose={() => setAsk(null)}
        title={ask === "return" ? "برگرداندن به حسابدار" : "کنار گذاشتن مدرک"}
        footer={
          <button
            className={ask === "return" ? btn.primary : btn.danger}
            disabled={!!busy || (ask === "return" && !reason.trim())}
            onClick={async () => {
              const r = await act(ask === "return" ? "return" : "discard", { note: reason });
              if (r) {
                setAsk(null);
                setReason("");
              }
            }}
          >
            {ask === "return" ? "برگرداندن" : "کنار گذاشتن"}
          </button>
        }
      >
        <label className="block">
          <span className="text-xs font-bold text-gray-500">{ask === "return" ? "چه چیزی باید اصلاح شود؟" : "دلیل (اختیاری): تکراری، بی‌ربط…"}</span>
          <textarea className={`${inputCls} mt-1 min-h-24`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        </label>
      </Sheet>
    </div>
  );
}

function KindButtons({ busy, prefix = "", suffix = "", onPick }: { busy: boolean; prefix?: string; suffix?: string; onPick: (k: SmartKind) => void }) {
  return (
    <>
      {READY_KINDS.map((k) => (
        <button key={k} type="button" className={btn.soft} disabled={busy} onClick={() => onPick(k)}>
          {prefix}
          {SMART_KIND_LABELS[k]}
          {suffix}
        </button>
      ))}
    </>
  );
}

function Row({ label, value }: { label: string; value: bigint }) {
  return (
    <div className="flex justify-between">
      <span className="text-gray-500">{label}</span>
      <Money value={value.toString()} />
    </div>
  );
}

function Flags({ flags }: { flags: Flag[] }) {
  const head = flags.filter((f) => f.line === undefined);
  const lineRed = flags.filter((f) => f.line !== undefined && f.level === "red").length;
  const lineAmber = flags.filter((f) => f.line !== undefined && f.level === "amber").length;
  if (!head.length && !lineRed && !lineAmber) return null;
  return (
    <Card className="p-4 space-y-1.5">
      {head.map((f, i) => (
        <p key={i} className={`text-xs flex items-start gap-1.5 ${f.level === "red" ? "text-red-600 font-bold" : f.level === "amber" ? "text-amber-700 dark:text-amber-400" : "text-emerald-600"}`}>
          {f.level === "green" ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
          <span>
            {f.msg}
            {f.href && <Link href={f.href} className="mr-1.5 text-blue-600 font-bold">دیدن ←</Link>}
          </span>
        </p>
      ))}
      {(lineRed > 0 || lineAmber > 0) && (
        <p className="text-xs text-gray-600 dark:text-gray-300">
          ردیف‌ها: {lineRed > 0 && <b className="text-red-600">{faNum(lineRed)} مورد قرمز</b>}
          {lineRed > 0 && lineAmber > 0 && "، "}
          {lineAmber > 0 && <span className="text-amber-700 dark:text-amber-400">{faNum(lineAmber)} مورد زرد</span>} — پایین کنار هر ردیف
        </p>
      )}
    </Card>
  );
}

function LineRow({
  i, l, level, flags, editable, partyId, allowCreate, onChange, onPick, onRemove,
}: {
  i: number;
  l: DraftLine;
  level: FlagLevel;
  flags: Flag[];
  editable: boolean;
  partyId: string | null;
  allowCreate: boolean;
  onChange: (p: Partial<DraftLine>) => void;
  onPick: (p: ProductOption) => void;
  onRemove: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [service, setService] = useState(!!l.accountId);
  const net = (big(l.unitPrice) * BigInt(Math.round(l.qty * 1000))) / 1000n - big(l.discount);
  const m = l.match ? MATCH_LABEL[l.match] : null;
  return (
    <div className={`px-4 py-3 border-r-4 ${l.skip ? "opacity-50 border-r-gray-300" : LEVEL_CLS[level]}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] text-gray-400">
            ردیف {faNum(i + 1)}
            {l.code ? ` · کد ${l.code}` : ""}
            {l.unit ? ` · ${l.unit}` : ""}
          </p>
          {editable && l.key.startsWith("m") ? (
            <input className={`${inputCls} mt-1 !py-1.5`} placeholder="شرح ردیف" value={l.title} onChange={(e) => onChange({ title: e.target.value })} />
          ) : (
            <p className="text-sm font-bold text-gray-900 dark:text-white">{l.title}</p>
          )}
        </div>
        {editable && (
          <div className="flex gap-1 shrink-0">
            <button type="button" className={btn.small} onClick={() => onChange({ skip: !l.skip })}>{l.skip ? "ثبت شود" : "کنار بگذار"}</button>
            {l.key.startsWith("m") && <button type="button" className={btn.small} onClick={onRemove} aria-label="حذف"><Trash2 className="w-3 h-3" /></button>}
          </div>
        )}
      </div>

      {!l.skip && (
        <>
          <div className="grid grid-cols-3 gap-2 mt-2">
            <label className="block">
              <span className="text-[10px] font-bold text-gray-500">تعداد ({l.unit || "واحد"})</span>
              <input
                className={`${inputCls} mt-0.5 !py-1.5 tabular-nums`}
                inputMode="decimal"
                disabled={!editable}
                value={l.qty ? faNum(l.qty) : ""}
                onChange={(e) => {
                  const n = Number(e.target.value.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace("٫", ".").replace(/[^\d.]/g, ""));
                  onChange({ qty: Number.isFinite(n) ? n : 0 });
                }}
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-bold text-gray-500">فی</span>
              <AmountInput className="mt-0.5" compact value={l.unitPrice} disabled={!editable} onChange={(val) => onChange({ unitPrice: val || "0" })} />
            </label>
            <label className="block">
              <span className="text-[10px] font-bold text-gray-500">تخفیف ردیف</span>
              <AmountInput className="mt-0.5" compact value={l.discount === "0" ? "" : l.discount} disabled={!editable} onChange={(val) => onChange({ discount: val || "0" })} />
            </label>
          </div>
          <p className="text-[11px] text-gray-500 mt-1">
            مبلغ ردیف: <b className="text-gray-800 dark:text-gray-200">{formatAmount(net)}</b>
            {l.printedTotal ? <> · روی فاکتور: {formatAmount(l.printedTotal)}</> : null}
          </p>

          {/* کالا یا حساب هزینه */}
          <div className="mt-2">
            {service ? (
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  {editable ? (
                    <AccountPicker
                      compact
                      value={l.accountId ? ({ id: l.accountId, code: "", name: l.accountName ?? "", detailKind: "NONE" } as AccountOption) : null}
                      onChange={(a) => onChange({ accountId: a?.id ?? null, accountName: a?.name ?? null, itemId: null, itemTitle: null, match: a ? "manual" : null })}
                    />
                  ) : (
                    <p className="text-xs font-bold">حساب: {l.accountName}</p>
                  )}
                </div>
                {editable && <button type="button" className={btn.small} onClick={() => { setService(false); onChange({ accountId: null, accountName: null }); }}>کالاست</button>}
              </div>
            ) : l.itemId && !changing ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs">←</span>
                <span className="text-xs font-bold text-blue-700 dark:text-blue-400">{l.itemTitle}</span>
                {l.itemCode && <span className="text-[10px] text-gray-400">کد {l.itemCode}</span>}
                {m && <Badge tone={m.tone}>{m.label}{l.match === "fuzzy" && l.score ? ` ${faNum(Math.round(l.score * 100))}٪` : ""}</Badge>}
                {editable && <button type="button" className="text-[11px] font-bold text-blue-600" onClick={() => setChanging(true)}>تغییر</button>}
              </div>
            ) : editable ? (
              <div className="space-y-1.5">
                <ProductPicker
                  onPick={(p) => {
                    onPick(p);
                    setChanging(false);
                  }}
                  priceFor="purchase"
                  partyId={partyId}
                  allowCreate={allowCreate}
                  placeholder={`کالای «${l.title.slice(0, 40)}» را جستجو کنید`}
                />
                <div className="flex flex-wrap gap-1.5">
                  {l.candidates?.filter((c) => c.id !== l.itemId).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={btn.small}
                      onClick={() => {
                        onPick({ id: c.id, title: c.title, sku: c.code, image: null, siteStock: 0, qty: 0, byWarehouse: {} });
                        setChanging(false);
                      }}
                    >
                      {c.title} <span className="text-gray-400">{faNum(Math.round(c.score * 100))}٪</span>
                    </button>
                  ))}
                  <button type="button" className={btn.small} onClick={() => setService(true)}>ردیف خدمت / هزینه</button>
                  {changing && <button type="button" className={btn.small} onClick={() => setChanging(false)}>انصراف</button>}
                </div>
              </div>
            ) : (
              <p className="text-xs text-red-600">کالا انتخاب نشده</p>
            )}
          </div>

          {l.itemId && !service && (
            <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-gray-500">
              <span>هر {l.unit || "واحد"} فاکتور =</span>
              <input
                className={`${inputCls} !w-16 !py-1 text-center tabular-nums`}
                inputMode="numeric"
                disabled={!editable}
                value={faNum(l.factor)}
                onChange={(e) => {
                  const n = parseInt(e.target.value.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/\D/g, ""), 10);
                  onChange({ factor: n >= 1 ? n : 1 });
                }}
              />
              <span>{l.itemUnit || "عدد"}</span>
              {l.factor > 1 && <span className="text-gray-400">← {faNum(Math.round(l.qty * l.factor * 1000) / 1000)} {l.itemUnit || "عدد"} به انبار</span>}
              {l.lastPrice && <span className="text-gray-400">· آخرین خرید: {formatAmount(l.lastPrice)} برای هر {l.itemUnit || "عدد"}</span>}
            </div>
          )}

          {flags.filter((f) => f.level !== "green").map((f, k) => (
            <p key={k} className={`text-[11px] mt-1.5 ${f.level === "red" ? "text-red-600 font-bold" : "text-amber-700 dark:text-amber-400"}`}>• {f.msg.replace(/^ردیف [۰-۹]+: /, "")}</p>
          ))}
        </>
      )}
    </div>
  );
}
