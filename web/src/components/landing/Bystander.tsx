// What someone who only watches can find out, for an ordinary and a private payment side by side. Used on the home page
// and in the simulation. The facts are in lib/privateDemo.
import { cn } from "@/lib/utils";
import { BYSTANDER } from "@/lib/privateDemo";
import { Eye, Lock } from "@/components/icons";

export function Bystander() {
  return (
    <div className="grid gap-x-5 md:grid-cols-2">
      {(["ordinary", "private"] as const).map((side) => {
        const priv = side === "private";
        return (
          // Both cards share the rows of the grid, so each question sits level with the same one next to it.
          <section
            key={side}
            data-theme={priv ? "dark" : undefined}
            aria-label={priv ? "What a bystander sees of a private invoice" : "What a bystander sees of an ordinary payment link"}
            className={cn("row-span-6 grid grid-rows-subgrid rounded-2xl border border-border p-5 text-foreground shadow-card max-md:[&:not(:first-child)]:mt-5 sm:p-6", priv ? "bg-canopy" : "bg-surface")}
          >
            <p className="pb-3 text-[17px] font-bold tracking-[-0.02em]">{priv ? "A private invoice" : "An ordinary payment link"}</p>
            {BYSTANDER.map((row) => {
              const { seen, text } = row[side];
              return (
                <div key={row.question} className="border-t border-border py-3.5">
                  <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13.5px] font-semibold text-muted">
                    {row.question}
                    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold", seen ? "bg-warning-soft text-warning" : "bg-success-soft text-success")}>
                      {seen ? <Eye size={13} aria-hidden /> : <Lock size={13} aria-hidden />}
                      {seen ? "Visible" : "Hidden"}
                    </span>
                  </p>
                  <p className="mt-1 text-[14.5px] font-medium leading-relaxed [overflow-wrap:anywhere]">{text}</p>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
