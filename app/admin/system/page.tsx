import ModuleHomePage from "@/components/admin/modules/ModuleHomePage";

export const dynamic = "force-dynamic";
export const metadata = { title: "تنظیمات و سیستم" };

/** پیشخوان تنظیمات و سیستم — docs/features/admin-sidebar.md */
export default function SystemHome() {
  return <ModuleHomePage moduleKey="system" />;
}
