import { allowPublic, tooMany } from "@/lib/guard";
import { getSnapshot } from "@/lib/server/markets";
import { fail, ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/* GET /api/markets: the four lending markets and the pools, as the pages show them. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "markets", 60, 1200))) return tooMany();
  const s = await getSnapshot();
  return s ? ok(s, 10) : fail(null);
}
