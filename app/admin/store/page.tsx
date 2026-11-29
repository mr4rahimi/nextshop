import ModuleHomePage from "@/components/admin/modules/ModuleHomePage";

export const dynamic = "force-dynamic";
export const metadata = { title: "فروشگاه آنلاین" };

/** پیشخوان فروشگاه آنلاین — docs/features/admin-sidebar.md */
export default function StoreHome() {
  return <ModuleHomePage moduleKey="store" />;
}
