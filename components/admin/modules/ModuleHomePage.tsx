import { getStaffAccess } from "@/lib/permissions";
import { canOpenPath } from "@/lib/admin-sections";
import { pathAllowedByPlan } from "@/lib/plan/features";
import { getLicenseState } from "@/lib/plan/license";
import { hiddenIntegrationHrefs } from "@/lib/integration/core/config";
import { ADMIN_MODULES } from "../modules";
import ModuleHome from "./ModuleHome";

/** پیشخوان ماژول با فیلتر دسترسی سمت سرور — بخشی که کاربر باز نمی‌کند به مرورگر نمی‌رسد */
export default async function ModuleHomePage({ moduleKey }: { moduleKey: string }) {
  const m = ADMIN_MODULES.find((x) => x.key === moduleKey);
  if (!m) return null;
  const [access, license, integOff] = await Promise.all([getStaffAccess(), getLicenseState(), hiddenIntegrationHrefs()]);
  const allowed = m.groups
    .flatMap((g) => g.links)
    .filter((l) => !l.target && !integOff.has(l.href))
    .filter((l) => {
      const path = l.href.split("?")[0];
      return (!access || canOpenPath(path, access)) && pathAllowedByPlan(path, license.panelFeatures);
    })
    .map((l) => l.href);
  return <ModuleHome moduleKey={moduleKey} allowed={allowed} />;
}
