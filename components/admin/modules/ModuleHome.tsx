"use client";

/**
 * پیشخوان یک ماژول — کاشی هر بخش در گروه‌های همان ماژول (`modules.ts`).
 * فهرست مجاز سمت سرور ساخته می‌شود (`ModuleHomePage`)؛ اینجا فقط چیدمان است.
 * مستندات: docs/features/admin-sidebar.md
 */

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { AppGrid } from "../AppGrid";
import { TONE_SOFT, type AppItem } from "../apps";
import { ADMIN_MODULES } from "../modules";
import HelpButton from "../worklist/HelpButton";

const norm = (s: string) => s.replace(/[يى]/g, "ی").replace(/ك/g, "ک").trim().toLowerCase();

export default function ModuleHome({ moduleKey, allowed }: { moduleKey: string; allowed: string[] }) {
  const m = ADMIN_MODULES.find((x) => x.key === moduleKey)!;
  const [q, setQ] = useState("");
  const ok = useMemo(() => new Set(allowed), [allowed]);
  const groups = useMemo(() => {
    const nq = norm(q);
    return m.groups
      .map((g) => ({
        g,
        apps: g.links
          .filter((l) => ok.has(l.href) && (!nq || norm(`${l.label} ${g.label} ${l.keywords ?? ""}`).includes(nq)))
          .map<AppItem>((l) => ({ href: l.href, label: l.label, icon: g.icon, tone: m.tone })),
      }))
      .filter((x) => x.apps.length);
  }, [m, ok, q]);
  const total = groups.reduce((n, x) => n + x.apps.length, 0);
  const M = m.icon;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4 rounded-3xl border border-[var(--adm-border)] bg-[var(--adm-surface)] p-5 shadow-[var(--adm-shadow)]">
        <span className={`flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-2xl ${TONE_SOFT[m.tone]}`}>
          <M className="h-7 w-7" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-gray-900 dark:text-white">{m.label}</h1>
            <HelpButton topic="panelMenu" />
          </div>
          <p className="mt-1 text-xs leading-6 text-gray-500">{m.desc}</p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`جستجو در ${m.short}…`}
            className="w-full rounded-xl border border-[var(--adm-border)] bg-[var(--adm-bg)] py-2.5 pl-3 pr-9 text-sm outline-none focus:border-blue-400"
          />
        </div>
      </div>

      {!total && <p className="py-10 text-center text-sm text-gray-400">بخشی پیدا نشد</p>}

      {groups.map(({ g, apps }) => {
        const G = g.icon;
        return (
          <section key={g.key}>
            <div className="mb-1 flex items-center gap-2 px-2">
              <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${TONE_SOFT[m.tone]}`}>
                <G className="h-4 w-4" aria-hidden />
              </span>
              <h2 className="text-sm font-black text-gray-900 dark:text-white">{g.label}</h2>
              <span className="text-[11px] text-gray-400">{apps.length.toLocaleString("fa-IR")} بخش</span>
            </div>
            <AppGrid apps={apps} mobileLimit={11} wide />
          </section>
        );
      })}
    </div>
  );
}
