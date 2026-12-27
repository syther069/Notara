// The page behind a link to a proof of earnings. How it opens, and for whom, is in ClosedLink.
import { earnings } from "@/lib/privateEarnings";
import { ClosedLink } from "@/components/app/ClosedLink";
import { EarningsView, SaveEarnings } from "@/components/app/EarningsProof";

export const PrivateEarningsPage = () => (
  <ClosedLink title="Proof of earnings" intro="A business wants to show you that it earned at least a certain amount." what="the proof" ask={earnings.open}>
    {(shown) => (
      <>
        <EarningsView shown={shown} />
        <SaveEarnings shown={shown} />
      </>
    )}
  </ClosedLink>
);
