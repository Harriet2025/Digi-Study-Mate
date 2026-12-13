import MembersOnly from "@/components/auth/MembersOnly";
import DrillSession from "@/components/drill/DrillSession";
import { Page } from "@/components/ui";

export const metadata = { title: "Daily drill · Study Mate" };

export default function DrillPage() {
  return (
    <MembersOnly>
      <Page narrow>
        <DrillSession />
      </Page>
    </MembersOnly>
  );
}
