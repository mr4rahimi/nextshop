import SmartInboxClient from "@/components/admin/accounting/smart/SmartInboxClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "ثبت هوشمند" };

/** ثبت هوشمند — docs/plans/smart-entry.md */
export default function Page() {
  return <SmartInboxClient />;
}
