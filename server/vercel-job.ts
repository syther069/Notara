// Vercel Function entry for the hourly schedule in scripts/build-vercel.mjs. It has no public address: only Vercel's
// scheduler can call it, so there is no secret to check. The status only shows up in the schedule's history.
import type { IncomingMessage, ServerResponse } from "node:http";
import { logPrivateJob } from "./private-job.ts";

export default async function job(_req: IncomingMessage, res: ServerResponse) {
  res.statusCode = (await logPrivateJob()) ? 200 : 500;
  res.end();
}
