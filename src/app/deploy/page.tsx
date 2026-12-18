import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { DeployPanel } from "@/components/deploy/DeployPanel";
import { CHAIN } from "@/config/brand";

export const dynamic = "force-dynamic";
export const metadata = { title: "Deploy (local)", robots: { index: false, follow: false } };

// Owner tool, local only: on any public host this route is a 404.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export default async function DeployPage() {
  const host = (await headers()).get("host") ?? "";
  if (!LOCAL_HOST.test(host)) notFound();
  return (
    <div className="wrap page">
      <h1>Deploy</h1>
      <p className="lede">
        Eleven transactions from one wallet on {CHAIN.name} ({CHAIN.id}), about 17.4M gas together. Use a wallet that sends nothing else meanwhile: every address below is computed from its transaction count, and the last two contracts refuse to exist if one is off.
      </p>
      <DeployPanel />
    </div>
  );
}
