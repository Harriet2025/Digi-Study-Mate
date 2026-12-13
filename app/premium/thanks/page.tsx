import MembersOnly from "@/components/auth/MembersOnly";
import PaymentReturn from "@/components/billing/PaymentReturn";
import { Page } from "@/components/ui";

export const metadata = { title: "Payment · Study Mate" };

/** Paystack sends the student here after paying, with ?reference=… (and ?trxref=…). */
export default async function PaymentReturnPage({ searchParams }: { searchParams: Promise<{ reference?: string; trxref?: string }> }) {
  const { reference, trxref } = await searchParams;
  const ref = typeof reference === "string" ? reference : typeof trxref === "string" ? trxref : "";
  return (
    <MembersOnly>
      <Page narrow>
        <PaymentReturn reference={ref} />
      </Page>
    </MembersOnly>
  );
}
