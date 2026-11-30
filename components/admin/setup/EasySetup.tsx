"use client";

/**
 * نصب آسان — راه‌اندازی مرحله‌به‌مرحله با راهنما (/admin/setup).
 *
 * فهرست مرحله‌ها و متن راهنما: `lib/setup/steps.ts`؛ وضعیت هر مرحله از خود
 * داده‌ها سمت سرور سنجیده می‌شود (`lib/setup/status.ts`) و با برگشتن به همین
 * صفحه (فوکوس پنجره) دوباره خوانده می‌شود. دکمه‌ی هر بخش همان صفحه را باز
 * می‌کند و «بازگشت به نصب آسان» شناور (`SetupReturnPill`) کاربر را برمی‌گرداند.
 *
 * مستندات: docs/features/easy-setup.md
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft, ArrowRight, Check, ChevronLeft, Clock, Lightbulb, ListChecks, Loader2, Minus, RotateCcw, SkipForward, Sparkles,
} from "lucide-react";
import { toJalali } from "@/lib/club/jalali";
import {
  CHANNELS, DEFAULT_PROFILE, PHASES, SETUP_STEPS, iconSrc, type SetupProfile, type SetupProfileKey, type SetupStep,
} from "@/lib/setup/steps";
import HelpButton from "../worklist/HelpButton";
import { RETURN_KEY } from "./SetupReturnPill";

type Status = "done" | "skipped" | "todo";

interface Data {
  state: { profile: SetupProfile | null; skipped: string[]; done: string[]; dismissed: boolean; current: string | null };
  steps: { key: string; status: Status; detail: string; auto: boolean }[];
  doneCount: number;
  total: number;
  complete: boolean;
  store: Record<string, string>;
  accMode: "NONE" | "HESABAN" | "INTERNAL";
}

async function api<T>(url: string, json?: unknown): Promise<T> {
  const r = await fetch(url, json === undefined ? undefined : {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? "انجام نشد");
  return d as T;
}

const fa = (n: number) => n.toLocaleString("fa-IR");

export default function EasySetup() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<Data>("/api/admin/setup");
      setData(d);
      setError(null);
      return d;
    } catch (e) {
      setError(e instanceof Error ? e.message : "بارگذاری نشد");
      return null;
    }
  }, []);

  // بار اول: مرحله‌ی ذخیره‌شده، وگرنه اولین مرحله‌ی انجام‌نشده
  useEffect(() => {
    localStorage.removeItem(RETURN_KEY);
    void load().then((d) => {
      if (!d) return;
      const keys = d.steps.map((s) => s.key);
      const saved = d.state.current && keys.includes(d.state.current) ? d.state.current : null;
      setCurrent(saved ?? d.steps.find((s) => s.status === "todo")?.key ?? keys[0] ?? null);
    });
  }, [load]);

  // برگشت از صفحه‌ی دیگر (تب یا پنجره) ← وضعیت تازه
  useEffect(() => {
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  const steps = useMemo(
    () => (data?.steps ?? []).map((s) => ({ ...s, def: SETUP_STEPS.find((d) => d.key === s.key)! })).filter((s) => s.def),
    [data],
  );
  const idx = Math.max(0, steps.findIndex((s) => s.key === current));
  const step = steps[idx];

  const go = useCallback((key: string) => {
    setCurrent(key);
    void api("/api/admin/setup", { current: key }).catch(() => {});
    document.getElementById("setup-step")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  async function act(body: Record<string, unknown>, advance: boolean) {
    setBusy(true);
    try {
      await api("/api/admin/setup", body);
      const d = await load();
      if (advance && d) {
        const keys = d.steps.map((s) => s.key);
        const from = keys.indexOf(step.key);
        const next = d.steps.slice(from + 1).find((s) => s.status === "todo") ?? d.steps[from + 1];
        if (next) go(next.key);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  if (!data || !step) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-sm text-[var(--adm-muted)]">
        {error ?? <Loader2 className="h-6 w-6 animate-spin" aria-label="در حال بارگذاری" />}
      </div>
    );
  }

  const pct = data.total ? Math.round((data.doneCount / data.total) * 100) : 0;
  const leftMinutes = steps.filter((s) => s.status === "todo").reduce((n, s) => n + s.def.minutes, 0);
  const nextTodo = steps.find((s) => s.status === "todo");

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 pb-24 lg:p-6">
      {/* ── سربرگ ── */}
      <section className="relative overflow-hidden rounded-3xl bg-[image:var(--adm-grad)] p-6 text-white shadow-[var(--adm-glow)] sm:p-8">
        <div aria-hidden className="pointer-events-none absolute -left-16 -top-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-white/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center gap-6">
          <img src={iconSrc(data.complete ? "party-popper" : "rocket")} alt="" width={72} height={72} className="h-[72px] w-[72px] drop-shadow-xl" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-black">نصب آسان</h1>
              <span className="[&_button]:text-white/80"><HelpButton topic="easySetup" /></span>
            </div>
            <p className="mt-1.5 max-w-xl text-sm leading-7 text-white/85">
              {data.complete
                ? "مرحله‌های اصلی تمام شد و فروشگاه آماده‌ی کار است. مرحله‌های اختیاری هر وقت خواستید همین‌جا هستند."
                : "قدم‌به‌قدم، با راهنمای ساده، همه‌ی بخش‌های مهم را راه می‌اندازیم. هر مرحله را که انجام دهید خودکار تیک می‌خورد؛ هر وقت خواستید وسط کار بروید و بعداً از همان‌جا ادامه دهید."}
            </p>
            {!data.complete && nextTodo && nextTodo.key !== step.key && (
              <button
                onClick={() => go(nextTodo.key)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-sm font-black text-[#5243c6] shadow-lg transition hover:bg-white/90"
              >
                ادامه: {nextTodo.def.title}
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
          <ProgressRing pct={pct} label={`${fa(data.doneCount)} از ${fa(data.total)}`} />
        </div>
        {!data.complete && leftMinutes > 0 && (
          <p className="relative mt-5 flex items-center gap-1.5 text-xs font-bold text-white/75">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            کار مانده: حدود {fa(leftMinutes)} دقیقه
          </p>
        )}
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* ── فهرست مرحله‌ها ── */}
        <nav aria-label="مرحله‌ها" className="rounded-3xl border border-[var(--adm-border)] bg-[var(--adm-surface)] p-3 shadow-[var(--adm-shadow)] lg:sticky lg:top-4">
          {PHASES.map((ph) => {
            const list = steps.filter((s) => s.def.phase === ph.key);
            if (!list.length) return null;
            const phDone = list.filter((s) => s.status !== "todo").length;
            return (
              <div key={ph.key} className="mb-2 last:mb-0">
                <div className="flex items-center gap-2 px-2 pb-1.5 pt-2">
                  <img src={iconSrc(ph.icon)} alt="" width={18} height={18} className="h-[18px] w-[18px]" />
                  <span className="flex-1 text-[11px] font-black text-[var(--adm-muted)]">{ph.label}</span>
                  <span className="text-[10px] font-bold tabular-nums text-[var(--adm-muted)]">{fa(phDone)}/{fa(list.length)}</span>
                </div>
                <ol className="relative space-y-0.5">
                  {list.map((s) => {
                    const n = steps.indexOf(s) + 1;
                    const on = s.key === step.key;
                    return (
                      <li key={s.key}>
                        <button
                          onClick={() => go(s.key)}
                          aria-current={on ? "step" : undefined}
                          className={`flex w-full items-center gap-2.5 rounded-2xl px-2 py-2 text-right transition ${
                            on ? "bg-[var(--adm-accent-soft)] ring-1 ring-inset ring-[var(--adm-accent)]/25" : "hover:bg-[var(--adm-hover)]"
                          }`}
                        >
                          <StepDot status={s.status} n={n} on={on} />
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-[12.5px] font-bold ${s.status === "skipped" ? "text-[var(--adm-muted)] line-through decoration-1" : "text-[var(--adm-text)]"}`}>
                              {s.def.title}
                            </span>
                            <span className="block truncate text-[10.5px] text-[var(--adm-muted)]">{s.def.short}</span>
                          </span>
                          {s.def.optional && s.status === "todo" && (
                            <span className="rounded-md bg-[var(--adm-surface-2)] px-1.5 py-0.5 text-[9.5px] font-bold text-[var(--adm-muted)]">اختیاری</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </nav>

        {/* ── مرحله ── */}
        <article
          id="setup-step"
          key={step.key}
          className="adm-pop-in scroll-mt-4 overflow-hidden rounded-3xl border border-[var(--adm-border)] bg-[var(--adm-surface)] shadow-[var(--adm-shadow-lg)]"
        >
          <div className="h-1 bg-[var(--adm-surface-2)]">
            <div className="h-full bg-[image:var(--adm-grad)] transition-[width] duration-500" style={{ width: `${((idx + 1) / steps.length) * 100}%` }} />
          </div>

          <div className="p-5 sm:p-8">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[var(--adm-muted)]">
              <span>مرحله‌ی {fa(idx + 1)} از {fa(steps.length)}</span>
              <span aria-hidden>·</span>
              <span>{PHASES.find((p) => p.key === step.def.phase)?.label}</span>
              <span aria-hidden>·</span>
              <span className="flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden />حدود {fa(step.def.minutes)} دقیقه</span>
              {step.def.optional && <span className="rounded-md bg-[var(--adm-surface-2)] px-1.5 py-0.5">اختیاری</span>}
            </div>

            <div className="mt-4 flex items-start gap-4">
              <span className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-2xl bg-[var(--adm-accent-soft)]">
                <img src={iconSrc(step.def.icon)} alt="" width={44} height={44} className="h-11 w-11" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-black text-[var(--adm-text)]">{step.def.title}</h2>
                <StatusPill status={step.status} detail={step.detail} auto={step.auto} />
              </div>
            </div>

            {step.key === "profile" && !data.state.profile && (
              <p className="mt-5 rounded-2xl bg-[var(--adm-surface-2)] p-4 text-sm leading-7 text-[var(--adm-text)]">
                <b>خوش آمدید!</b> این راهنما شما را از صفر تا اولین فروش همراهی می‌کند. لازم نیست چیزی از قبل بدانید؛
                هر مرحله می‌گوید چرا لازم است و دقیقاً کجا را بزنید.
              </p>
            )}

            <section className="mt-6">
              <h3 className="flex items-center gap-1.5 text-sm font-black text-[var(--adm-text)]">
                <Lightbulb className="h-4 w-4 text-[var(--adm-amber)]" aria-hidden />
                چرا این مرحله؟
              </h3>
              <p className="mt-2 text-sm leading-7 text-[var(--adm-muted)]">{step.def.why}</p>
            </section>

            <section className="mt-6">
              <h3 className="flex items-center gap-1.5 text-sm font-black text-[var(--adm-text)]">
                <ListChecks className="h-4 w-4 text-[var(--adm-accent)]" aria-hidden />
                چه کار کنید
              </h3>
              <ol className="mt-3 space-y-2.5">
                {step.def.how.map((h, i) => (
                  <li key={i} className="flex gap-3 text-sm leading-7 text-[var(--adm-text)]">
                    <span className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[var(--adm-accent-soft)] text-[11px] font-black text-[var(--adm-accent)]">
                      {fa(i + 1)}
                    </span>
                    <span>{h}</span>
                  </li>
                ))}
              </ol>
            </section>

            {step.def.inline === "profile" && <ProfileForm initial={data.state.profile} busy={busy} onSave={(p) => act({ profile: p }, true)} />}
            {step.def.inline === "store" && <StoreForm initial={data.store} busy={busy} onSave={(s) => act({ store: s }, true)} />}
            {step.def.inline === "accounting" && <AccountingForm mode={data.accMode} onDone={() => act({}, true)} />}

            {step.def.tip && (
              <p className="mt-6 flex gap-2.5 rounded-2xl border border-[var(--adm-amber)]/25 bg-[var(--adm-amber)]/[0.07] p-4 text-[13px] leading-7 text-[var(--adm-text)]">
                <Sparkles className="mt-1 h-4 w-4 flex-shrink-0 text-[var(--adm-amber)]" aria-hidden />
                <span><b>نکته: </b>{step.def.tip}</span>
              </p>
            )}

            {step.def.actions.length > 0 && (
              <div className="mt-6 flex flex-wrap gap-2">
                {step.def.actions.map((a, i) => (
                  <Link
                    key={a.href}
                    href={a.href}
                    onClick={() => localStorage.setItem(RETURN_KEY, JSON.stringify({ key: step.key, title: step.def.title, at: Date.now() }))}
                    className={
                      a.primary || (i === 0 && !step.def.inline)
                        ? "inline-flex items-center gap-1.5 rounded-xl bg-[image:var(--adm-grad)] px-5 py-2.5 text-sm font-black text-white shadow-[var(--adm-glow)] transition hover:brightness-110"
                        : "inline-flex items-center gap-1.5 rounded-xl border border-[var(--adm-border-strong)] px-4 py-2.5 text-sm font-bold text-[var(--adm-text)] transition hover:bg-[var(--adm-hover)]"
                    }
                  >
                    {a.label}
                    <ChevronLeft className="h-4 w-4" aria-hidden />
                  </Link>
                ))}
              </div>
            )}
            {step.def.actions.length > 0 && !step.def.inline && (
              <p className="mt-2 text-[11px] text-[var(--adm-muted)]">کارتان که تمام شد، دکمه‌ی «بازگشت به نصب آسان» پایین صفحه شما را برمی‌گرداند.</p>
            )}

            {error && <p className="mt-4 text-sm font-bold text-red-600">{error}</p>}
          </div>

          {/* ── ناوبری ── */}
          <footer className="flex flex-wrap items-center gap-2 border-t border-[var(--adm-border)] bg-[var(--adm-surface-2)] px-5 py-4 sm:px-8">
            <button
              onClick={() => idx > 0 && go(steps[idx - 1].key)}
              disabled={idx === 0}
              className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-bold text-[var(--adm-muted)] transition hover:bg-[var(--adm-hover)] hover:text-[var(--adm-text)] disabled:opacity-40"
            >
              <ArrowRight className="h-4 w-4" aria-hidden />
              قبلی
            </button>
            <div className="flex-1" />
            {step.status === "skipped" ? (
              <button onClick={() => act({ unskip: step.key }, false)} disabled={busy} className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-bold text-[var(--adm-muted)] transition hover:bg-[var(--adm-hover)] disabled:opacity-50">
                <RotateCcw className="h-4 w-4" aria-hidden />
                برگرداندن به کارها
              </button>
            ) : step.status === "todo" && step.key !== "profile" ? (
              <button onClick={() => act({ skip: step.key }, true)} disabled={busy} className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-bold text-[var(--adm-muted)] transition hover:bg-[var(--adm-hover)] disabled:opacity-50">
                <SkipForward className="h-4 w-4" aria-hidden />
                {step.def.optional ? "لازم ندارم" : "بعداً"}
              </button>
            ) : step.status === "done" && !step.auto ? (
              <button onClick={() => act({ undone: step.key }, false)} disabled={busy} className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-bold text-[var(--adm-muted)] transition hover:bg-[var(--adm-hover)] disabled:opacity-50">
                <RotateCcw className="h-4 w-4" aria-hidden />
                هنوز تمام نشده
              </button>
            ) : null}
            {step.status === "todo" && !step.def.inline ? (
              <button onClick={() => act({ done: step.key }, true)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--adm-text)] px-4 py-2 text-sm font-black text-[var(--adm-surface)] transition hover:opacity-90 disabled:opacity-50">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                انجام دادم
              </button>
            ) : idx < steps.length - 1 ? (
              <button onClick={() => go(steps[idx + 1].key)} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--adm-text)] px-4 py-2 text-sm font-black text-[var(--adm-surface)] transition hover:opacity-90">
                مرحله‌ی بعد
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </footer>
        </article>
      </div>
    </div>
  );
}

// ── اجزا ─────────────────────────────────────────────────────────────────

function ProgressRing({ pct, label }: { pct: number; label: string }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-24 w-24 flex-shrink-0" role="img" aria-label={`پیشرفت ${fa(pct)} درصد`}>
      <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="rgb(255 255 255 / 0.22)" strokeWidth="7" />
        <circle
          cx="40" cy="40" r={r} fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} className="transition-[stroke-dashoffset] duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-black tabular-nums">{fa(pct)}٪</span>
        <span className="text-[10px] font-bold text-white/75">{label}</span>
      </div>
    </div>
  );
}

function StepDot({ status, n, on }: { status: Status; n: number; on: boolean }) {
  if (status === "done") {
    return (
      <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm shadow-emerald-500/30">
        <Check className="h-4 w-4" strokeWidth={3} aria-label="انجام شد" />
      </span>
    );
  }
  if (status === "skipped") {
    return (
      <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-[var(--adm-surface-2)] text-[var(--adm-muted)]">
        <Minus className="h-4 w-4" aria-label="رد شد" />
      </span>
    );
  }
  return (
    <span
      className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-black ${
        on ? "bg-[image:var(--adm-grad)] text-white shadow-[var(--adm-glow)]" : "border-2 border-[var(--adm-border-strong)] text-[var(--adm-muted)]"
      }`}
    >
      {fa(n)}
    </span>
  );
}

function StatusPill({ status, detail, auto }: { status: Status; detail: string; auto: boolean }) {
  const cls =
    status === "done"
      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : status === "skipped"
        ? "bg-[var(--adm-surface-2)] text-[var(--adm-muted)]"
        : "bg-amber-500/10 text-amber-700 dark:text-amber-300";
  const head = status === "done" ? (auto ? "انجام شد" : "انجام شد (تأیید شما)") : status === "skipped" ? "رد شد" : "مانده";
  return (
    <p className={`mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${cls}`}>
      {status === "done" ? <Check className="h-3.5 w-3.5 flex-shrink-0" aria-hidden /> : <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-current" />}
      <span className="truncate">{head}{detail ? ` · ${detail}` : ""}</span>
    </p>
  );
}

const inputCls =
  "w-full rounded-xl border border-[var(--adm-border-strong)] bg-[var(--adm-surface)] px-3.5 py-2.5 text-sm text-[var(--adm-text)] outline-none transition placeholder:text-[var(--adm-muted)]/60 focus:border-[var(--adm-accent)] focus:ring-4 focus:ring-[var(--adm-accent)]/15";

function FormBox({ children }: { children: React.ReactNode }) {
  return <div className="mt-6 rounded-2xl border border-[var(--adm-border)] bg-[var(--adm-surface-2)] p-4 sm:p-5">{children}</div>;
}

function SaveButton({ busy, children, disabled }: { busy: boolean; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="submit"
      disabled={busy || disabled}
      className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[image:var(--adm-grad)] px-5 py-2.5 text-sm font-black text-white shadow-[var(--adm-glow)] transition hover:brightness-110 disabled:opacity-50"
    >
      {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

function ProfileForm({ initial, busy, onSave }: { initial: SetupProfile | null; busy: boolean; onSave: (p: SetupProfile) => void }) {
  const [p, setP] = useState<SetupProfile>(initial ?? DEFAULT_PROFILE);
  const toggle = (k: SetupProfileKey) =>
    setP((x) => ({ ...x, channels: x.channels.includes(k) ? x.channels.filter((c) => c !== k) : [...x.channels, k] }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(p); }} className="mt-6">
      <p className="text-xs font-black text-[var(--adm-muted)]">کجا می‌فروشید؟</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        {CHANNELS.map((c) => {
          const on = p.channels.includes(c.key);
          return (
            <button
              type="button"
              key={c.key}
              onClick={() => toggle(c.key)}
              aria-pressed={on}
              className={`relative rounded-2xl border p-4 text-right transition ${
                on ? "border-[var(--adm-accent)] bg-[var(--adm-accent-soft)] ring-2 ring-[var(--adm-accent)]/20" : "border-[var(--adm-border-strong)] hover:border-[var(--adm-accent)]/50"
              }`}
            >
              {on && (
                <span className="absolute left-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--adm-accent)] text-white">
                  <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
                </span>
              )}
              <img src={iconSrc(c.icon)} alt="" width={36} height={36} className="h-9 w-9" />
              <span className="mt-2 block text-sm font-black text-[var(--adm-text)]">{c.label}</span>
              <span className="mt-1 block text-[11.5px] leading-6 text-[var(--adm-muted)]">{c.desc}</span>
            </button>
          );
        })}
      </div>

      <p className="mt-5 text-xs font-black text-[var(--adm-muted)]">حساب‌وکتاب</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {([
          ["internal", "حسابداری داخلی پنل", "پیشنهادی — فاکتور، انبار، صندوق و بانک و سود و زیان، همه خودکار در همین پنل.", "ledger"],
          ["none", "فعلاً بدون حسابداری", "فقط فروشگاه و سفارش؛ موجودی را دستی در صفحه‌ی محصول عوض می‌کنید.", "clipboard"],
        ] as const).map(([k, label, desc, icon]) => {
          const on = p.accounting === k;
          return (
            <button
              type="button"
              key={k}
              onClick={() => setP((x) => ({ ...x, accounting: k }))}
              aria-pressed={on}
              className={`flex items-start gap-3 rounded-2xl border p-4 text-right transition ${
                on ? "border-[var(--adm-accent)] bg-[var(--adm-accent-soft)] ring-2 ring-[var(--adm-accent)]/20" : "border-[var(--adm-border-strong)] hover:border-[var(--adm-accent)]/50"
              }`}
            >
              <img src={iconSrc(icon)} alt="" width={32} height={32} className="h-8 w-8 flex-shrink-0" />
              <span>
                <span className="block text-sm font-black text-[var(--adm-text)]">{label}</span>
                <span className="mt-1 block text-[11.5px] leading-6 text-[var(--adm-muted)]">{desc}</span>
              </span>
            </button>
          );
        })}
      </div>
      <SaveButton busy={busy} disabled={!p.channels.length}>ذخیره و ادامه</SaveButton>
      {!p.channels.length && <p className="mt-2 text-xs text-amber-600">دست‌کم یک روش فروش را انتخاب کنید.</p>}
    </form>
  );
}

const STORE_INPUTS: { key: string; label: string; placeholder: string; wide?: boolean; ltr?: boolean }[] = [
  { key: "storeName", label: "نام فروشگاه *", placeholder: "مثلاً: پوشاک آرین" },
  { key: "sitePhone", label: "تلفن تماس *", placeholder: "۰۲۱۱۲۳۴۵۶۷۸", ltr: true },
  { key: "siteEmail", label: "ایمیل", placeholder: "info@example.ir", ltr: true },
  { key: "siteProvince", label: "استان", placeholder: "تهران" },
  { key: "siteCity", label: "شهر", placeholder: "تهران" },
  { key: "siteAddress", label: "آدرس", placeholder: "خیابان، کوچه، پلاک", wide: true },
];

function StoreForm({ initial, busy, onSave }: { initial: Record<string, string>; busy: boolean; onSave: (s: Record<string, string>) => void }) {
  const [s, setS] = useState(initial);
  return (
    <FormBox>
      <form onSubmit={(e) => { e.preventDefault(); onSave(s); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          {STORE_INPUTS.map((f) => (
            <label key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
              <span className="mb-1 block text-xs font-bold text-[var(--adm-muted)]">{f.label}</span>
              <input
                value={s[f.key] ?? ""}
                onChange={(e) => setS((x) => ({ ...x, [f.key]: e.target.value }))}
                placeholder={f.placeholder}
                dir={f.ltr ? "ltr" : undefined}
                className={`${inputCls} ${f.ltr ? "text-left" : ""}`}
              />
            </label>
          ))}
        </div>
        <SaveButton busy={busy} disabled={!s.storeName?.trim() || !s.sitePhone?.trim()}>ذخیره و ادامه</SaveButton>
      </form>
    </FormBox>
  );
}

function AccountingForm({ mode, onDone }: { mode: Data["accMode"]; onDone: () => void }) {
  const thisYear = toJalali(new Date()).year;
  const [year, setYear] = useState(thisYear);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (mode === "INTERNAL") {
    return (
      <FormBox>
        <p className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-300">
          <Check className="h-4 w-4" aria-hidden />
          حسابداری داخلی روشن است.
        </p>
        <Link href="/admin/accounting" className="mt-2 inline-block text-xs font-bold text-[var(--adm-accent)] hover:underline">رفتن به حسابداری</Link>
      </FormBox>
    );
  }

  async function activate() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/admin/accounting/setup", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jalaliYear: year }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error ?? "انجام نشد");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormBox>
      {mode === "HESABAN" && (
        <p className="mb-3 rounded-xl bg-amber-500/10 p-3 text-xs leading-6 text-amber-700 dark:text-amber-300">
          الان حسابداری بیرونی این کسب‌وکار است. با روشن کردن حسابداری داخلی، ارسال فاکتور به حسابداری بیرونی خاموش می‌شود.
        </p>
      )}
      <p className="text-xs font-black text-[var(--adm-muted)]">سال مالی</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
          <button
            key={y}
            type="button"
            onClick={() => setYear(y)}
            aria-pressed={year === y}
            className={`rounded-xl border px-4 py-2 text-sm font-black tabular-nums transition ${
              year === y ? "border-[var(--adm-accent)] bg-[var(--adm-accent-soft)] text-[var(--adm-accent)]" : "border-[var(--adm-border-strong)] text-[var(--adm-text)] hover:border-[var(--adm-accent)]/50"
            }`}
          >
            {fa(y).replace(/٬/g, "")}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-[var(--adm-muted)]">از ۱ فروردین {fa(year).replace(/٬/g, "")} تا پایان اسفند همان سال.</p>
      <button
        type="button"
        onClick={() => void activate()}
        disabled={busy}
        className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[image:var(--adm-grad)] px-5 py-2.5 text-sm font-black text-white shadow-[var(--adm-glow)] transition hover:brightness-110 disabled:opacity-50"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        روشن کردن حسابداری
      </button>
      {error && <p className="mt-2 text-xs font-bold text-red-600">{error}</p>}
    </FormBox>
  );
}

export type { SetupStep };
