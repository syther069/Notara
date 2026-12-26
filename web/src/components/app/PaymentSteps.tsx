// Where a private payment stands, for the client. Each step is something Notara really knows, so none is ever guessed.
import { cn } from "@/lib/utils";
import { CircleCheck } from "@/components/icons";

const STEPS = ["Sent from your wallet", "Seen by NEAR Intents", "Paid"];

/** `done` is how many steps are finished. */
export function PaymentSteps({ done }: { done: number }) {
  return (
    <ol aria-label="Where your payment stands" className="grid grid-cols-3 gap-2">
      {STEPS.map((step, i) => (
        <li key={step} aria-current={i === done ? "step" : undefined} className={cn("flex flex-col gap-2 text-[13px] font-semibold leading-snug", i > done && "text-muted")}>
          <span aria-hidden className={cn("h-1.5 rounded-full", i < done ? "bg-highlight" : i === done ? "bg-highlight/40 motion-safe:animate-pulse" : "bg-default")} />
          <span className="flex items-start gap-1.5">
            {i < done && <CircleCheck size={15} aria-hidden className="mt-px shrink-0 text-highlight" />}
            <span>{step}<span className="sr-only">{i < done ? ", done" : i === done ? ", waiting" : ", not yet"}</span></span>
          </span>
        </li>
      ))}
    </ol>
  );
}
