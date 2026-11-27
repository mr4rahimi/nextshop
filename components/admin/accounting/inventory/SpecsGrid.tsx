"use client";

/**
 * ویرایشگر جدولی مشخصات — docs/plans/item-specs.md بخش ۹.
 * هر مدل یک سطر، هر مشخصه یک ستون؛ چسباندن از اکسل، پرکردن ستون برای سطرهای انتخاب‌شده،
 * ذخیره‌ی همه یا هیچ با نشان دادن خانه‌ی ایراددار.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { faNum } from "@/lib/accounting/money";
import { VIS } from "./ModelSpecsSheet";
import { api, btn, Card, Empty, ErrorText, inputCls } from "../ui";

interface GField {
  id: string;
  name: string;
  type: string;
  unit: string | null;
  options: string[];
  visibility: "INTERNAL" | "PUBLIC" | "FILTER";
  required: boolean;
  section: string | null;
}
interface GRow {
  id: string;
  code: string | null;
  title: string;
  items: number;
  hasProduct: boolean;
  untemplated: boolean;
  values: Record<string, string>;
}
interface Grid {
  template: { id: string; name: string };
  fields: GField[];
  rows: GRow[];
  total: number;
  capped: boolean;
  parties: { id: string; name: string; code: number }[];
}

const norm = (s: string) => s.replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[‌\s]+/g, " ").trim().toLowerCase();

export default function SpecsGrid({
  templates,
  groups,
  onToast,
}: {
  templates: { id: string; name: string }[];
  groups: { id: string; path: string }[];
  onToast: (m: string) => void;
}) {
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [groupId, setGroupId] = useState("");
  const [q, setQ] = useState("");
  const [untemplated, setUntemplated] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [fill, setFill] = useState<{ fieldId: string; value: string }>({ fieldId: "", value: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const table = useRef<HTMLTableElement>(null);

  const dirtyCount = useMemo(() => Object.values(edits).reduce((n, r) => n + Object.keys(r).length, 0), [edits]);

  const load = useCallback(() => {
    if (!templateId) return;
    const p = new URLSearchParams({ template: templateId, ...(groupId ? { group: groupId } : {}), ...(q ? { q } : {}), ...(untemplated ? { untemplated: "1" } : {}), ...(incomplete ? { incomplete: "1" } : {}) });
    setError(null);
    api<Grid>(`/api/admin/accounting/items/specs/grid?${p}`)
      .then((g) => {
        setGrid(g);
        setEdits({});
        setErrors({});
        setSelected(new Set());
        setFill((f) => ({ fieldId: g.fields.some((x) => x.id === f.fieldId) ? f.fieldId : (g.fields[0]?.id ?? ""), value: "" }));
      })
      .catch((e) => setError(e.message));
  }, [templateId, groupId, q, untemplated, incomplete]);
  useEffect(() => {
    if (dirtyCount && !confirm("تغییرهای ذخیره‌نشده از بین می‌رود. ادامه؟")) return;
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
    // تغییر فیلتر فقط؛ dirtyCount عمداً بیرون است
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const fieldOf = useMemo(() => new Map((grid?.fields ?? []).map((f) => [f.id, f])), [grid]);
  const partyByName = useMemo(() => new Map((grid?.parties ?? []).map((p) => [norm(p.name), p.id])), [grid]);
  const partyName = useMemo(() => new Map((grid?.parties ?? []).map((p) => [p.id, p.name])), [grid]);

  const valueOf = (row: GRow, fid: string) => edits[row.id]?.[fid] ?? row.values[fid] ?? "";
  /** متن آزاد (چسباندن، پرکردن) ← مقدار خانه: گزینه/شخص/بله‌خیر با نام */
  const coerce = (f: GField, raw: string): string => {
    const v = raw.trim();
    if (!v) return "";
    if (f.type === "SELECT") return f.options.find((o) => norm(o) === norm(v)) ?? v;
    if (f.type === "BOOL") return ["1", "بله", "دارد", "true"].includes(v.toLowerCase()) ? "1" : ["0", "خیر", "ندارد", "false"].includes(v.toLowerCase()) ? "0" : v;
    if (f.type === "PARTY") return partyByName.get(norm(v)) ?? (partyName.has(v) ? v : v);
    return v;
  };
  const setCell = (row: GRow, fid: string, v: string) => {
    setEdits((cur) => {
      const r = { ...(cur[row.id] ?? {}) };
      if ((row.values[fid] ?? "") === v) delete r[fid];
      else r[fid] = v;
      const next = { ...cur, [row.id]: r };
      if (!Object.keys(r).length) delete next[row.id];
      return next;
    });
    setErrors((e) => {
      if (!e[`${row.id}|${fid}`]) return e;
      const n = { ...e };
      delete n[`${row.id}|${fid}`];
      return n;
    });
  };

  function onPaste(e: ClipboardEvent, ri: number, ci: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!grid || (!text.includes("\t") && !text.includes("\n"))) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
    lines.forEach((cells, dr) => {
      const row = grid.rows[ri + dr];
      if (!row) return;
      cells.forEach((cell, dc) => {
        const f = grid.fields[ci + dc];
        if (f) setCell(row, f.id, coerce(f, cell));
      });
    });
    onToast(`${faNum(lines.length)} سطر چسبانده شد — پیش از ذخیره بررسی کنید`);
  }

  function onKey(e: KeyboardEvent, ri: number, ci: number) {
    const move = e.key === "Enter" || e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!move) return;
    const el = table.current?.querySelector<HTMLElement>(`[data-cell="${ri + move}:${ci}"]`);
    if (el) {
      e.preventDefault();
      el.focus();
    }
  }

  function applyFill() {
    if (!grid) return;
    const f = fieldOf.get(fill.fieldId);
    if (!f) return;
    const targets = selected.size ? grid.rows.filter((r) => selected.has(r.id)) : grid.rows;
    if (!selected.size && !confirm(`«${f.name}» برای همه‌ی ${faNum(targets.length)} سطر پر شود؟`)) return;
    for (const r of targets) setCell(r, f.id, coerce(f, fill.value));
  }

  async function save() {
    if (!grid || !dirtyCount) return;
    setBusy(true);
    setError(null);
    try {
      const rows = Object.entries(edits).map(([modelId, values]) => ({ modelId, values }));
      const r = await fetch("/api/admin/accounting/items/specs/grid", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateId: grid.template.id, rows }) });
      const d = await r.json();
      if (r.status === 422 && Array.isArray(d.errors)) {
        const map: Record<string, string> = {};
        for (const x of d.errors as { modelId: string; fieldId: string | null; message: string }[]) map[`${x.modelId}|${x.fieldId ?? "_"}`] = x.message;
        setErrors(map);
        setError(`${faNum(d.errors.length)} خانه ایراد دارد (قرمز) — هیچ چیز ذخیره نشد. ${d.errors[0].message}`);
        return;
      }
      if (!r.ok) throw new Error(d.error ?? "ذخیره نشد");
      onToast(`${faNum(d.models)} مدل ذخیره شد · ${faNum(d.changed)} مقدار تغییر کرد · ${faNum(d.published)} محصول سایت به‌روز شد`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ذخیره نشد");
    } finally {
      setBusy(false);
    }
  }

  if (!templates.length) return <Card><Empty title="اول یک قالب بسازید" desc="ویرایشگر جدولی مدل‌های یک قالب را با هم نشان می‌دهد." /></Card>;

  const cellCls = "w-full min-w-[7.5rem] bg-transparent px-2 py-1.5 text-xs outline-none focus:bg-blue-50 dark:focus:bg-blue-500/10 rounded";
  const fillField = fieldOf.get(fill.fieldId);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={`${inputCls} w-auto`} aria-label="قالب">
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select value={groupId} onChange={(e) => setGroupId(e.target.value)} className={`${inputCls} w-auto`} aria-label="گروه">
          <option value="">همه‌ی گروه‌ها</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.path}
            </option>
          ))}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="کد یا نام مدل" className={`${inputCls} flex-1 min-w-[10rem]`} />
      </div>
      <div className="flex flex-wrap items-center gap-4 text-xs font-bold text-gray-600 dark:text-gray-300">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={incomplete} onChange={(e) => setIncomplete(e.target.checked)} /> فقط ناقص‌ها
        </label>
        <label className="flex items-center gap-1.5" title="مدل‌های بی‌قالب هم بیایند؛ با ذخیره همین قالب را می‌گیرند">
          <input type="checkbox" checked={untemplated} onChange={(e) => setUntemplated(e.target.checked)} /> مدل‌های بی‌قالب هم
        </label>
        <span className="text-[11px] font-normal text-gray-400">از اکسل کپی کنید و روی اولین خانه Ctrl+V بزنید؛ Enter به خانه‌ی پایین می‌رود.</span>
      </div>
      <ErrorText>{error}</ErrorText>

      {grid && grid.fields.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-gray-50 dark:bg-white/5 px-3 py-2">
          <span className="text-xs font-bold">پرکردن ستون</span>
          <select value={fill.fieldId} onChange={(e) => setFill({ fieldId: e.target.value, value: "" })} className={`${inputCls} !py-1.5 w-auto`}>
            {grid.fields.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          {fillField && (fillField.type === "SELECT" || fillField.type === "BOOL" || fillField.type === "PARTY") ? (
            <select value={fill.value} onChange={(e) => setFill({ ...fill, value: e.target.value })} className={`${inputCls} !py-1.5 w-auto`}>
              <option value="">— خالی —</option>
              {fillField.type === "SELECT" && fillField.options.map((o) => <option key={o} value={o}>{o}</option>)}
              {fillField.type === "BOOL" && (
                <>
                  <option value="1">بله</option>
                  <option value="0">خیر</option>
                </>
              )}
              {fillField.type === "PARTY" && grid.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : (
            <input value={fill.value} onChange={(e) => setFill({ ...fill, value: e.target.value })} placeholder="مقدار" className={`${inputCls} !py-1.5 w-40`} />
          )}
          <button onClick={applyFill} className={btn.small}>
            {selected.size ? `اعمال روی ${faNum(selected.size)} سطر انتخاب‌شده` : "اعمال روی همه‌ی سطرها"}
          </button>
        </div>
      )}

      {grid && (
        <Card className="overflow-hidden">
          {grid.rows.length ? (
            <div className="overflow-auto max-h-[65vh]">
              <table ref={table} className="text-xs border-separate border-spacing-0">
                <thead className="sticky top-0 z-20 bg-[var(--adm-surface)]">
                  <tr>
                    <th className="sticky right-0 z-30 bg-[var(--adm-surface)] border-b border-l border-gray-100 dark:border-white/10 px-2 py-2 text-right">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label="انتخاب همه"
                          checked={selected.size === grid.rows.length}
                          onChange={(e) => setSelected(e.target.checked ? new Set(grid.rows.map((r) => r.id)) : new Set())}
                        />
                        <span className="font-black">مدل ({faNum(grid.total)})</span>
                      </label>
                    </th>
                    {grid.fields.map((f) => (
                      <th key={f.id} className="border-b border-gray-100 dark:border-white/10 px-2 py-2 text-right font-black whitespace-nowrap" title={`${VIS[f.visibility].label}${f.section ? ` · ${f.section}` : ""}`}>
                        <span className="ml-1">{VIS[f.visibility].icon}</span>
                        {f.name}
                        {f.required && <span className="text-red-500">*</span>}
                        {f.unit && <span className="block text-[9px] font-normal text-gray-400">{f.unit}</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grid.rows.map((row, ri) => {
                    const rowErr = errors[`${row.id}|_`];
                    return (
                      <tr key={row.id} className={selected.has(row.id) ? "bg-blue-500/5" : ""}>
                        <td className={`sticky right-0 z-10 bg-[var(--adm-surface)] border-b border-l border-gray-50 dark:border-white/5 px-2 py-1 ${rowErr ? "text-red-600" : ""}`} title={rowErr}>
                          <label className="flex items-center gap-2 max-w-[16rem]">
                            <input type="checkbox" checked={selected.has(row.id)} onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(row.id); else n.delete(row.id); return n; })} />
                            <span className="min-w-0">
                              <span className="block truncate font-bold">
                                {row.code && <span dir="ltr" className="font-mono text-[10px] text-gray-400 ml-1">{row.code}</span>}
                                {row.title}
                              </span>
                              <span className="text-[9px] text-gray-400">
                                {faNum(row.items)} تنوع{row.hasProduct ? " · در سایت" : ""}
                                {row.untemplated && <span className="text-amber-600"> · بی‌قالب</span>}
                              </span>
                            </span>
                          </label>
                        </td>
                        {grid.fields.map((f, ci) => {
                          const v = valueOf(row, f.id);
                          const dirty = edits[row.id]?.[f.id] !== undefined;
                          const err = errors[`${row.id}|${f.id}`];
                          const common = {
                            "data-cell": `${ri}:${ci}`,
                            onPaste: (e: ClipboardEvent) => onPaste(e, ri, ci),
                            onKeyDown: (e: KeyboardEvent) => onKey(e, ri, ci),
                            title: err,
                            className: cellCls,
                          };
                          const bad = f.type === "SELECT" && v && !f.options.includes(v);
                          return (
                            <td
                              key={f.id}
                              className={`border-b border-gray-50 dark:border-white/5 p-0.5 ${err || bad ? "bg-red-500/10" : dirty ? "bg-amber-500/10" : !v && f.required ? "bg-gray-500/[0.04]" : ""}`}
                            >
                              {f.type === "SELECT" ? (
                                <select {...common} value={v} onChange={(e) => setCell(row, f.id, e.target.value)}>
                                  <option value="">—</option>
                                  {bad && <option value={v}>⚠ {v}</option>}
                                  {f.options.map((o) => (
                                    <option key={o} value={o}>
                                      {o}
                                    </option>
                                  ))}
                                </select>
                              ) : f.type === "BOOL" ? (
                                <select {...common} value={v} onChange={(e) => setCell(row, f.id, e.target.value)}>
                                  <option value="">—</option>
                                  <option value="1">بله</option>
                                  <option value="0">خیر</option>
                                </select>
                              ) : f.type === "PARTY" ? (
                                <select {...common} value={v} onChange={(e) => setCell(row, f.id, e.target.value)}>
                                  <option value="">—</option>
                                  {v && !partyName.has(v) && <option value={v}>⚠ {v}</option>}
                                  {grid.parties.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  {...common}
                                  value={v}
                                  onChange={(e) => setCell(row, f.id, e.target.value)}
                                  type={f.type === "DATE" ? "date" : "text"}
                                  inputMode={f.type === "NUMBER" ? "decimal" : undefined}
                                  dir={f.type === "NUMBER" ? "ltr" : undefined}
                                  placeholder={f.type === "MULTI" ? f.options.slice(0, 2).join("، ") : undefined}
                                />
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="مدلی نیست" desc={untemplated ? "با این فیلترها مدلی پیدا نشد." : "هنوز مدلی این قالب را ندارد — «مدل‌های بی‌قالب هم» را بزنید تا مدل‌های بی‌قالب هم بیایند."} />
          )}
          {grid.capped && <p className="px-4 py-2 text-[11px] text-amber-700 bg-amber-50 dark:bg-amber-500/10">فقط {faNum(grid.rows.length)} مدل اول از {faNum(grid.total)} نشان داده شد — با گروه یا جستجو محدود کنید.</p>}
        </Card>
      )}

      {dirtyCount > 0 && (
        <div className="sticky bottom-3 z-30 flex items-center justify-between gap-2 rounded-2xl bg-gray-900 text-white dark:bg-white dark:text-gray-900 px-4 py-3 shadow-2xl">
          <span className="text-sm font-bold">
            {faNum(dirtyCount)} خانه در {faNum(Object.keys(edits).length)} مدل تغییر کرد
          </span>
          <span className="flex gap-2">
            <button onClick={() => { setEdits({}); setErrors({}); }} className="px-3 py-2 rounded-xl text-xs font-bold bg-white/10 dark:bg-black/10">
              برگرداندن
            </button>
            <button onClick={save} disabled={busy} className="px-4 py-2 rounded-xl text-xs font-black bg-blue-600 text-white disabled:opacity-50">
              {busy ? "در حال ذخیره…" : "ذخیره و انتشار"}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
