import EasySetup from "@/components/admin/setup/EasySetup";

export const dynamic = "force-dynamic";
export const metadata = { title: "نصب آسان" };

/** نصب آسان — راه‌اندازی مرحله‌به‌مرحله (docs/features/easy-setup.md) */
export default function SetupPage() {
  return <EasySetup />;
}
