import { allowPublic, tooMany } from "@/lib/guard";
import { getLoans } from "@/lib/server/loans";
import { publicError } from "@/lib/server/public-error";
import { fail, ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* GET /api/loans: every one-time address with its position. Takes no parameters on purpose: a request says nothing about who is asking. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "loans", 60, 1200))) return tooMany();
  try {
    return ok(await getLoans(), 2);
  } catch (e) {
    publicError("loans", e);
    return fail(e);
  }
}
