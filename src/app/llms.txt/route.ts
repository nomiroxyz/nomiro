import { BRAND, CHAIN, TOKEN, hasGithub } from "@/config/brand";
import { ASSETS, CONTRACTS, depositsOpen, EXTERNAL, isDeployed, MARKETS, PARAMS, TEAM_PROOF, assetBy } from "@/config/contracts";

export const dynamic = "force-static";

/* GET /llms.txt: the site in plain text, with the limits first. */
export function GET() {
  const live = isDeployed();
  const body = `# ${BRAND.name}

> ${BRAND.description}

State: ${live ? `contracts deployed on ${CHAIN.name} (chain id ${CHAIN.id}) and their source verified on the explorer. ${depositsOpen() ? "Deposits are open" : "Deposits are NOT open yet, because the publisher program that approves them is not running, so nobody can borrow yet"}${TEAM_PROOF.length ? ". The team's own loan is listed on /evidence" : ""}` : "contracts are written and tested but NOT deployed; nobody can deposit or borrow yet"}.
Token ${BRAND.symbol}: ${TOKEN.isLive ? BRAND.ca : "does not exist yet (address TBA)"}.

## Limits
- The loan, its size, its liquidation price and all its steps are public under the one-time address. Deposits and exits are public too.
- Only the link between a deposit and its later use is not published. Amounts, timing and a small pool can give it away.
- Losing the key or its passphrase means losing deposits and collateral. Nobody can reset it.
- Loans can be liquidated. Issuers of stock tokens can pause, block or burn them, also inside a pool.
- A publisher key of the team approves deposits against a screening list. It cannot move funds. A deposit that is not approved can leave in public to the address that paid.
- The owner can replace the publisher, change deposit caps and name the token for the burn once, each after a public wait that was set to ${PARAMS.timelockSeconds / 3600} hours at deployment. The owner can also shorten that wait and change the timelock roles: that proposal waits first, later ones wait only the new time.
- A step sent from your own wallet instead of a relayer shows that wallet as the sender.
- Loan notes wait for the team when money from outside NomiroFlows may be in them, or when its Morpho events cannot be read completely.

## How
A note in a pool is withdrawn with a zero-knowledge proof made in the browser. In the same transaction NomiroFlows supplies it to Morpho Blue for a one-time address, borrows USDG for it and puts the USDG in a pool as a new note. Borrow fee ${PARAMS.borrowFeeBps / 100}%.

## Contracts on ${CHAIN.name}
${live ? `- NomiroVault ${CONTRACTS.vault}\n- NomiroFlows ${CONTRACTS.flows}\n- NomiroFeeRouter ${CONTRACTS.feeRouter}\n- NomiroTimelock ${CONTRACTS.timelock}\n- WithdrawalVerifier ${CONTRACTS.withdrawalVerifier}\n- CommitmentVerifier ${CONTRACTS.commitmentVerifier}\n${ASSETS.map((a) => `- Pool ${a.symbol} ${CONTRACTS.pools[a.key]}`).join("\n")}` : "- ours: not deployed"}
- Morpho Blue ${EXTERNAL.morpho}
${MARKETS.map((m) => `- ${assetBy(m.key)!.symbol} market ${m.id}, limit ${m.lltv * 100}%`).join("\n")}

## Pages
${["/loan", "/stats", "/method", "/evidence", "/token", "/roadmap"].map((p) => `- ${BRAND.url}${p}`).join("\n")}
- ${BRAND.url}/api/proof (JSON)
- ${BRAND.url}/api/markets (JSON)
${hasGithub ? `- ${BRAND.github}\n` : ""}`;
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
