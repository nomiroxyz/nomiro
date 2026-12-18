import { LoanApp } from "@/components/loan/LoanApp";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({ path: "/loan", title: "Open a loan | NOMIRO", description: "Make a key, deposit a stock token or USDG, and borrow USDG from a one-time address. Keys and proofs stay in your browser." });

export default function LoanPage() {
  return (
    <div className="wrap page">
      <h1>Borrow USDG</h1>
      <p className="lede">Deposit a stock token into a pool, then open the loan from a new address. Keys and proofs stay in this browser.</p>
      <LoanApp />
    </div>
  );
}
