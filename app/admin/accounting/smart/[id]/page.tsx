import SmartReviewClient from "@/components/admin/accounting/smart/SmartReviewClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "بازبینی مدرک" };

/** بازبینی مدرک ثبت هوشمند — docs/plans/smart-entry.md */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SmartReviewClient key={id} id={id} />;
}
