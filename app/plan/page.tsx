import MembersOnly from "@/components/auth/MembersOnly";
import PlanView from "@/components/plan/PlanView";
import { Page } from "@/components/ui";

export const metadata = { title: "Exam countdown · Study Mate" };

export default function PlanPage() {
  return (
    <MembersOnly>
      <Page>
        <PlanView />
      </Page>
    </MembersOnly>
  );
}
