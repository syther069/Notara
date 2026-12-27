// The page behind a link that explains one withdrawal. How it opens, and for whom, is in ClosedLink.
import { origins } from "@/lib/privateOrigin";
import { ClosedLink } from "@/components/app/ClosedLink";
import { OriginView, SaveOrigin } from "@/components/app/OriginView";

export const PrivateOriginPage = () => (
  <ClosedLink title="Where this money came from" intro="A business wants to show you where one of its withdrawals came from." what="the report" ask={origins.open}>
    {(shown) => (
      <>
        <OriginView shown={shown} />
        <SaveOrigin shown={shown} />
      </>
    )}
  </ClosedLink>
);
