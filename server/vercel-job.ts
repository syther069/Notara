// Vercel Function entry for the hourly schedule in scripts/build-vercel.mjs. It has no public address: only Vercel's
// scheduler can call it, so there is no secret to check. The status only shows up in the schedule's history.
import type { IncomingMessage, ServerResponse } from "node:http";
import { runPrivateJob } from "./private-job.ts";

export default async function job(_req: IncomingMessage, res: ServerResponse) {
  try {
    console.log((await runPrivateJob()) ? "Private payments job: done" : "Private payments job: nothing to do, private storage isn't set up");
    res.statusCode = 200;
  } catch (e: any) {
    // Database errors can quote rows, so only the kind of error is logged.
    console.error("Private payments job failed:", e?.code ?? e?.name);
    res.statusCode = 500;
  }
  res.end();
}
