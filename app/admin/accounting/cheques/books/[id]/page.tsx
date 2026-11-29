import ChequeBookDetail from "@/components/admin/accounting/cash/ChequeBookDetail";

export const dynamic = "force-dynamic";
export const metadata = { title: "گزارش دسته‌چک" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ChequeBookDetail id={id} />;
}
