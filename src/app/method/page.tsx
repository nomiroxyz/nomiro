import Link from "next/link";
import { Addr, List, Row } from "@/components/site/ui";
import { CONTRACTS, depositsOpen, EXTERNAL, isDeployed, PARAMS } from "@/config/contracts";
import { waitText } from "@/lib/format";
import { pageMeta } from "@/lib/seo";
import { getSnapshot } from "@/lib/server/markets";
import { relayerUrl } from "@/lib/server/relayer";

// The relayer and the current waiting time are read when the page is opened.
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ path: "/method", title: "How a loan works | NOMIRO", description: "The steps of a NOMIRO loan, what stays public, every way to lose funds, and who can change what." });

const GAS = [
  ["Deposit", "0.46M"],
  ["Open a loan", "1.20M"],
  ["Repay and take collateral out", "1.29M"],
  ["Take collateral out only", "0.58M"],
  ["Cash out", "0.52M"],
];

export default async function Method() {
  const wait = (await getSnapshot())?.settingsDelay ?? null;
  return (
    <div className="wrap page">
      <h1>How a loan works</h1>
      <p className="lede">A pool breaks the link between the wallet that paid in and the address that borrows. Everything else about the loan is an ordinary, public Morpho Blue position.</p>
      <div className="rows mt-20">
        <Row id="steps" title="The steps">
          <p>First, your browser makes one random key. All note secrets, loan addresses and exit addresses come from it, so one encrypted backup covers them all.</p>
          <p>Second, you deposit a stock token or USDG from any wallet. The pool stores a note: a code that only your key can spend. New deposits wait until the publisher approves them, at most once every {PARAMS.publishEveryMinutes} minutes.{isDeployed() && !depositsOpen() ? " That program is not running yet, so this site does not take deposits for now." : ""}</p>
          <p>Third, your browser proves that you own one approved note without saying which. In one transaction NomiroFlows takes it out of the pool, supplies it to Morpho Blue for a fresh one-time address, borrows USDG for that address and puts the USDG back into a pool as a new note.</p>
          <p>To close, a USDG note pays the debt and the collateral becomes a note again, also in one transaction.</p>
        </Row>
        <Row id="sender" title="Who sends the transaction">
          <p>The proof and the one-time key&apos;s signature fix every amount and address. The sender can refuse or delay a step and cannot change it. It is paid from the step itself.</p>
          <p>You can also send a step from your own wallet. Everyone then sees that this wallet sent it.{relayerUrl() ? "" : " No relayer is set up for this site yet, so this is the only way for now."}</p>
          <p>Someone who sees a step before it lands can use up its two Morpho signatures. Opening then fails and nothing is spent. Repaying still goes through, and the collateral stays in the position. The stronger setting leaves the Morpho permission on, so there are no signatures to use up. With it on, NomiroFlows still does nothing without a new signature from your key.</p>
        </Row>
        <Row id="public" title="What stays public">
          <List
            items={[
              "Your deposit: wallet, asset, amount and time.",
              "The loan: one-time address, collateral, debt, liquidation price, and every later change.",
              "Each pool exit: amount, time and receiving address.",
              "Which steps belong to one loan, because they share the one-time address.",
            ]}
          />
          <p>Only the link between a deposit and its later use is not published. It can still be guessed: from an unusual amount, from a short time between two steps, or because few people use the pool. With one person in a pool there is nothing to hide among. The real count is on the <Link className="link" href="/stats">stats page</Link>.</p>

        </Row>
        <Row id="seen" title="What our servers can see">
          <p>The lists of all deposits and all loan positions are the same download for everyone. Your browser picks your entries out of them, so no request names your notes or asks about your loans. Your key, passphrase and backup never leave the browser.</p>
          <p>Some things we can still see:</p>
          <List
            items={[
              "When you send a step, our server and the relayer receive that step: its one-time address, its amounts and the time. Our server sees your IP address with it, the relayer and its RPC provider see our server's.",
              "When a wallet is connected, our server sees that wallet's address with your IP address, because the page reads its balance.",
              "So our server could connect a wallet with a loan, or two loans with each other, by IP address and time. The site's own programs do not write down IP addresses next to steps or wallets. Counters against overload hold your network address for a few minutes at most. The company that hosts the server may keep its own access logs.",
              "If our server does not answer, public data and your wallet's balance are read from an RPC provider directly, which then sees your IP address. The only time a loan address is part of this is when you send a step from your own wallet, because its gas has to be estimated. The same goes for the exit right: that transaction names its deposit, as it also does on the chain.",
              "With an exit address made from your key, the exit right is sent directly to the RPC provider. It sees your IP address and that address.",
              "When you open a link to the block explorer, the explorer sees your IP address and what you opened.",
            ]}
          />
          <p>If you do not want us to be able to connect two steps, send them from different network addresses and without your deposit wallet connected.</p>
        </Row>
        <Row id="copies" title="When someone copies your deposit code">
          <p>The code of a deposit is public, so a stranger can make a second deposit with it, smaller or larger, even before yours lands. Yours stays fully usable. The copier loses his tokens, because only your key could spend that copy.</p>
          <p>Both deposits share one spending mark, though, so using the copy would make your real one unusable. Your key therefore derives its codes from the wallet that pays. A copy from another wallet never matches, and this app never lists, adds up or spends one. It also never uses a code twice, or one that is already on the chain. If you write your own software for these pools, do the same.</p>
        </Row>
        <Row id="outside" title="Money that reaches a loan from outside">
          <p>Morpho lets anyone add collateral to any loan, or repay any debt. The one-time address can also withdraw on Morpho directly. Nobody can forbid that, so two separate checks keep such money out of the pools.</p>
          <p>The contract counts the collateral that came in through NomiroFlows. It lends only against that, and returns only that. It lowers the count when collateral is missing, for example after a liquidation. Someone else&apos;s collateral neither blocks nor changes closing your loan.</p>
          <p>The contract cannot see collateral that left directly and was replaced before the next step, or who repaid a debt. So the publisher reads the loan&apos;s Morpho events. Later notes of that loan wait for a person at the team in two cases. The first: collateral left the loan directly or by liquidation, and somebody else put collateral in. The smaller of the two totals counts. The second: somebody repaid debt from outside NomiroFlows. Totals up to 1 USDG, 0.005 NVDA, 0.005 GOOGL, 0.001 SPY or 0.001 QQQ are ignored. Notes also wait when the events cannot be read completely. This check is only as good as the chain data the publisher receives.</p>
          <p>As long as no collateral has left in one of those ways, a stranger who adds some cannot make your notes wait. A stranger who repays more than 1 USDG of your debt can, and that money is then yours. Repaying on Morpho yourself has the same effect. The team can let a waiting note through and records the reason. If a payer is on the screening list, that takes a second entry for that address. A waiting note can always leave in public through its exit address.</p>
          <p>Collateral somebody else added belongs to the one-time address. It can be withdrawn only on Morpho directly, with the loan&apos;s one-time key from the Key and backup tab. That address needs a little ETH for gas, and the withdrawal is public.</p>
        </Row>
        <Row id="losses" title="Ways to lose funds">
          <List
            items={[
              "Liquidation. When the collateral price falls far enough, anyone can repay the debt and take the collateral with a bonus. Markets for stocks move while exchanges are closed.",
              "A lost key or passphrase. Deposits, loan proceeds and collateral under that key stay locked for good.",
              "A stolen backup with a weak passphrase, or a computer somebody else controls.",
              "The issuer of a stock token or of USDG. It can pause transfers, block an address or burn a balance. If it did that to a pool, everyone in that pool would be affected.",
              "A price feed that is wrong or stops, or a fault in Morpho Blue. NOMIRO uses them as they are.",
              "A fault in the pool contracts, the proof system or NomiroFlows. The pools and circuits come from the open-source Privacy Pools project; the vault and the loan flows are new code.",
              "The proof system's setup. The files come from its public ceremony. If all its participants had worked together, false proofs could be made.",
              "Waiting. If the publisher or the relayer stops, private steps stop. The exit right and your own wallet still work.",
            ]}
          />
        </Row>
        <Row id="exit" title="The exit right">
          <p>The address recorded with a note can always take the whole note out of the pool, in public, without approval, relayer or this site. For a deposit that is the wallet that paid. For a note made by a loan step it is a fresh address that your key controls; it needs a little ETH for gas.</p>
        </Row>
        <Row id="powers" title="Who can change what">
          <table className="tbl stack">
            <thead>
              <tr>
                <th>Role</th>
                <th>Can</th>
                <th>Cannot</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-l="Role">Publisher, one key of the team</td>
                <td data-l="Can">Approve deposits and loan notes, delay them, or leave one out</td>
                <td data-l="Cannot">Move funds, withdraw an approval, stop the exit right</td>
              </tr>
              <tr>
                <td data-l="Role">Owner, after a wait that everyone can see, set to {PARAMS.timelockSeconds / 3600} hours at deployment</td>
                <td data-l="Can">Replace the publisher, change deposit caps, name the $NOMIRO token for the burn once, change the length of the wait and who holds the timelock roles</td>
                <td data-l="Cannot">Pause, upgrade, change fees or markets, touch pools or loans</td>
              </tr>
              <tr>
                <td data-l="Role">Relayer</td>
                <td data-l="Can">Refuse or delay a step</td>
                <td data-l="Cannot">Change a step</td>
              </tr>
              <tr>
                <td data-l="Role">NomiroFlows</td>
                <td data-l="Can">Carry out a step you signed</td>
                <td data-l="Cannot">Be owned or changed, act on a loan without your signature, or turn somebody else&apos;s collateral into more notes than you put in</td>
              </tr>
            </tbody>
          </table>
          <p>Caps never apply to loan proceeds or returned collateral, so a full pool cannot trap a loan.</p>
          <p>The wait is not fixed for good. The owner can propose a shorter one; that proposal waits like any other, and every change after it then waits only the new time. {CONTRACTS.timelock ? <>The timelock contract is <Addr a={CONTRACTS.timelock} />. {wait === null ? "Its current wait could not be read just now." : `Its wait now, read from the chain: ${waitText(wait)}.`}</> : "The timelock contract is not deployed yet."}</p>
        </Row>
        <Row id="screening" title="Screening">
          <p>Before approving a public deposit, the publisher compares the paying address with a screening list. A flagged deposit is not approved. It can only leave through the exit right, back to the address that paid. Notes made by loan steps are approved unless money may have come in <Link className="link" href="#outside">from outside</Link>. Then the publisher holds them and looks at who paid.</p>
        </Row>
        <Row id="fees" title="Fees">
          <p>NOMIRO takes {PARAMS.borrowFeeBps / 100}% of the USDG you borrow, once. The rate is fixed in the contract. Half goes to the team. Half is kept for buying and burning $NOMIRO, and waits in the contract until the token is named there. The relayer takes its gas cost plus a margin. Interest goes to Morpho&apos;s lenders.</p>
        </Row>
        <Row id="gas" title="Gas">
          <table className="tbl">
            <tbody>
              {GAS.map(([a, b]) => (
                <tr key={a}>
                  <td>{a}</td>
                  <td className="r">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>Highest value measured in our tests with real proofs. Checking a proof and updating the pool tree are most of it.</p>
        </Row>
        <Row id="built" title="Built on">
          <p>
            Lending: Morpho Blue at <Addr a={EXTERNAL.morpho} />. Pools and circuits: Privacy Pools by 0xbow, unchanged. Prices: Chainlink feeds, read through Morpho&apos;s oracle contracts. All addresses are on the{" "}
            <Link className="link" href="/evidence">
              evidence page
            </Link>
            .
          </p>
        </Row>
      </div>
    </div>
  );
}
