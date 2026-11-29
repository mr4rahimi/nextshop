import ModuleHomePage from "@/components/admin/modules/ModuleHomePage";

export const dynamic = "force-dynamic";
export const metadata = { title: "باشگاه مشتریان" };

/** پیشخوان باشگاه مشتریان (مشتریان، کمپین، پیامک) — docs/features/admin-sidebar.md */
export default function ClubHome() {
  return <ModuleHomePage moduleKey="club" />;
}
