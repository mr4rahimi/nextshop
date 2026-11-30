import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/permissions";
import { getLicenseState } from "@/lib/plan/license";
import { readSetupState, setupOverview, writeSetupState } from "@/lib/setup/status";
import { SETUP_STEPS, type SetupProfile, type SetupProfileKey } from "@/lib/setup/steps";
import { logActivity } from "@/lib/activity";

export const dynamic = "force-dynamic";

const STORE_FIELDS = ["storeName", "sitePhone", "siteEmail", "siteAddress", "siteCity", "siteProvince"] as const;
type StoreField = (typeof STORE_FIELDS)[number];

// GET /api/admin/setup — مرحله‌ها با وضعیت + مقدارهای فرم مشخصات فروشگاه
export async function GET(req: NextRequest) {
  const guard = await requirePermission("PANEL_SETTINGS");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });

  const license = await getLicenseState();
  const overview = await setupOverview(guard.access, license.panelFeatures);
  if (req.nextUrl.searchParams.get("summary")) {
    // کارت پیشخوان فقط برای سایت تازه (یا کسی که نصب آسان را شروع کرده) — سایت جاافتاده را آزار نمی‌دهد
    const orders = await prisma.order.count();
    return NextResponse.json({
      fresh: orders < 10,
      doneCount: overview.doneCount,
      total: overview.total,
      complete: overview.complete,
      dismissed: overview.state.dismissed,
      started: !!overview.state.profile,
    });
  }

  const [store, acc] = await Promise.all([
    prisma.storeSettings.findUnique({
      where: { id: "singleton" },
      select: Object.fromEntries(STORE_FIELDS.map((f) => [f, true])) as Record<StoreField, true>,
    }),
    prisma.accSettings.findUnique({ where: { id: "singleton" }, select: { mode: true } }),
  ]);

  return NextResponse.json({
    ...overview,
    store: Object.fromEntries(STORE_FIELDS.map((f) => [f, (store as Record<string, string | null> | null)?.[f] ?? ""])),
    accMode: acc?.mode ?? "NONE",
  });
}

// PATCH /api/admin/setup — انتخاب نوع کسب‌وکار، رد/تأیید مرحله، بستن کارت پیشخوان، ذخیره‌ی مشخصات
export async function PATCH(req: NextRequest) {
  const guard = await requirePermission("PANEL_SETTINGS");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });

  const body = (await req.json().catch(() => null)) as {
    profile?: SetupProfile;
    skip?: string; unskip?: string; done?: string; undone?: string;
    dismissed?: boolean; current?: string;
    store?: Partial<Record<StoreField, string>>;
  } | null;
  if (!body) return NextResponse.json({ error: "درخواست نامعتبر است" }, { status: 400 });

  const known = (k?: string) => !!k && SETUP_STEPS.some((s) => s.key === k);
  const state = await readSetupState();
  const patch: Parameters<typeof writeSetupState>[0] = {};

  if (body.profile) {
    const channels = (body.profile.channels ?? []).filter((c): c is SetupProfileKey => ["online", "shop", "market"].includes(c));
    if (!channels.length) return NextResponse.json({ error: "دست‌کم یک روش فروش را انتخاب کنید" }, { status: 400 });
    patch.profile = { channels, accounting: body.profile.accounting === "none" ? "none" : "internal" };
  }
  if (known(body.skip)) {
    patch.skipped = [...new Set([...state.skipped, body.skip!])];
    patch.done = state.done.filter((k) => k !== body.skip);
  }
  if (known(body.unskip)) patch.skipped = state.skipped.filter((k) => k !== body.unskip);
  if (known(body.done)) {
    patch.done = [...new Set([...state.done, body.done!])];
    patch.skipped = (patch.skipped ?? state.skipped).filter((k) => k !== body.done);
  }
  if (known(body.undone)) patch.done = state.done.filter((k) => k !== body.undone);
  if (typeof body.dismissed === "boolean") patch.dismissed = body.dismissed;
  if (known(body.current)) patch.current = body.current!;

  if (body.store) {
    const data: Partial<Record<StoreField, string | null>> = {};
    for (const f of STORE_FIELDS) {
      const v = body.store[f];
      if (typeof v === "string") data[f] = v.trim() || null;
    }
    if (!data.storeName) return NextResponse.json({ error: "نام فروشگاه را بنویسید" }, { status: 400 });
    // فقط همین فیلدها — PUT تنظیمات سایت فیلدهای نفرستاده را خالی می‌کند
    await prisma.storeSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } });
    await logActivity({
      action: "UPDATE", entity: "SETTINGS", entityId: "store", entityTitle: "مشخصات فروشگاه",
      summary: "مشخصات فروشگاه از نصب آسان ذخیره شد",
    }).catch(() => {});
  }

  const next = await writeSetupState(patch);
  return NextResponse.json({ ok: true, state: next });
}
