// The page behind a link that explains one withdrawal. How it opens, and for whom, is in ClosedLink.
import { origins } from "@/lib/privateOrigin";
import { ClosedLink } from "@/components/app/ClosedLink";
import { OriginView, SaveOrigin } from "@/components/app/OriginView";

export const PrivateOriginPage = () => (
  <ClosedLink title="Where this money came from" what="Report" intro="A business wants to show you where one of its withdrawals came from. Type the six-digit code they gave you. You don't need a wallet or an account." open="Open the report" ask={origins.open}>
    {(shown) => (
      <>
        <OriginView shown={shown} />
        <SaveOrigin shown={shown} />
      </>
    )}
  </ClosedLink>
);
