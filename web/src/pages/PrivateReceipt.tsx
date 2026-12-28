// The page behind a link to one receipt. How it opens, and for whom, is in ClosedLink.
import { receipts } from "@/lib/privateReceipt";
import { ClosedLink } from "@/components/app/ClosedLink";
import { SharedReceiptView } from "@/components/app/PrivateReceipt";
import { SaveReceipt } from "@/components/app/SaveReceipt";

export const PrivateReceiptPage = () => (
  <ClosedLink title="Payment receipt" intro="Someone wants to show you a receipt for one payment. Type the six-digit code they gave you. You don't need a wallet or an account." open="Open the receipt" ask={receipts.open}>
    {(shown) => (
      <>
        <SharedReceiptView shown={shown} />
        <SaveReceipt note="The file has only what you see here."><SharedReceiptView shown={shown} saved /></SaveReceipt>
      </>
    )}
  </ClosedLink>
);
