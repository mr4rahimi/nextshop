import RenumberClient from "@/components/admin/accounting/RenumberClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "مرتب‌سازی شماره‌ی اسناد" };

export default function Page() {
  return <RenumberClient />;
}
