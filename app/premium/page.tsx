import MembersOnly from "@/components/auth/MembersOnly";
import PremiumView from "@/components/billing/PremiumView";
import { Page } from "@/components/ui";

export const metadata = { title: "Premium · Study Mate" };

export default function PremiumPage() {
  return (
    <MembersOnly>
      <Page>
        <PremiumView />
      </Page>
    </MembersOnly>
  );
}
