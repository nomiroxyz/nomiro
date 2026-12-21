import { Addr, Row, Tx } from "@/components/site/ui";
import { FileCheck } from "@/components/evidence/FileCheck";
import { ProofBox } from "@/components/home/ProofBox";
import { BRAND, hasGithub } from "@/config/brand";
import circuits from "@/config/circuits.json";
import { ASSETS, CONTRACTS, EXTERNAL, MARKETS, TEAM_PROOF, assetBy, depositsOpen, isDeployed } from "@/config/contracts";
import creation from "@/lib/contracts/creation.json";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({ path: "/evidence", title: "Evidence | NOMIRO", description: "Every address, market and proof file NOMIRO relies on, with checks your own browser can run." });

export default function Evidence() {
  const ours: [string, string][] = [
    ["NomiroVault", CONTRACTS.vault],
    ["NomiroFlows", CONTRACTS.flows],
    ["NomiroFeeRouter", CONTRACTS.feeRouter],
    ["NomiroTimelock", CONTRACTS.timelock],
    ["WithdrawalVerifier", CONTRACTS.withdrawalVerifier],
    ["CommitmentVerifier", CONTRACTS.commitmentVerifier],
    ...ASSETS.map((a): [string, string] => [`Pool ${a.symbol}`, CONTRACTS.pools[a.key] ?? ""]),
  ];
  return (
    <div className="wrap page">
      <h1>Evidence</h1>
      <p className="lede">What this site relies on, and how to check it without trusting us.</p>
      <ProofBox />
      <div className="rows mt-20">
        <Row id="files" title="Proof files">
          <p>Your browser makes each proof with these files. They come from this site and are used only when their sha256 matches the value compiled into the page. The key files are the ones from the public ceremony of the Privacy Pools project, and they match the verifier contracts.</p>
          <FileCheck files={circuits} />
        </Row>
        <Row id="contracts" title="Our contracts">
          {isDeployed() ? <p data-testid="contracts-state">Deployed on Robinhood Chain on 21 December 2026. The source of every contract is verified on the explorer; each address opens there. {depositsOpen() ? "" : "Deposits are not open yet, because the program that approves them is not running."}</p> : null}
          {isDeployed() ? (
            <dl className="kv left">
              {ours.map(([n, a]) => (
                <div key={n} className="contents">
                  <dt>{n}</dt>
                  <dd>
                    <Addr a={a} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p data-testid="contracts-state">None is deployed yet. Addresses appear here with their deployment transactions.</p>
          )}
          {CONTRACTS.deployTxs.length ? <p className="small text-muted">The {CONTRACTS.deployTxs.length} deployment transactions, in order:</p> : null}
          {CONTRACTS.deployTxs.map((h) => (
            <Tx key={h} h={h} />
          ))}
          <p className="small text-muted">sha256 of each creation code, so the deployment can be compared with the source:</p>
          <dl className="kv left">
            {Object.entries(creation).map(([n, c]) => (
              <div key={n} className="contents">
                <dt>{n}</dt>
                <dd className="mono">{c.sha256}</dd>
              </div>
            ))}
          </dl>
        </Row>
        <Row id="team" title="Our own loan">
          {TEAM_PROOF.length ? (
            TEAM_PROOF.map((x) => (
              <p key={x.oneTime}>
                {x.label}: <Addr a={x.oneTime} />, funded in <Tx h={x.fundingTx} />
                {x.closingTx ? <>. Closed: repaid, with the collateral taken out, in <Tx h={x.closingTx} /></> : null}
              </p>
            ))
          ) : (
            <p>Not made yet. It will be a small loan opened by the team from a pool, with its address and transactions listed here.</p>
          )}
        </Row>
        <Row id="markets" title="Lending markets">
          <p>
            Morpho Blue: <Addr a={EXTERNAL.morpho} />
          </p>
          <div className="grid gap-5">
            {MARKETS.map((m) => {
              const a = assetBy(m.key)!;
              return (
                <dl key={m.key} className="kv left">
                  <dt>{a.symbol}</dt>
                  <dd>
                    <Addr a={a.address} />
                  </dd>
                  <dt>Market id</dt>
                  <dd className="mono">{m.id}</dd>
                  <dt>Oracle</dt>
                  <dd>
                    <Addr a={m.oracle} />
                  </dd>
                </dl>
              );
            })}
          </div>
          <p className="small text-muted">NomiroFlows checks on deployment that each oracle comes from Morpho&apos;s own oracle factory, uses the same interest model and has a limit of at most 77%.</p>
        </Row>
        <Row id="other" title="Other contracts">
          <dl className="kv left">
            {(
              [
                ["USDG", EXTERNAL.usdg],
                ["Interest model", EXTERNAL.irm],
                ["Oracle factory", EXTERNAL.oracleFactory],
                ["Poseidon hash, two inputs", EXTERNAL.poseidonT3],
                ["Poseidon hash, three inputs", EXTERNAL.poseidonT4],
              ] as const
            ).map(([n, a]) => (
              <div key={n} className="contents">
                <dt>{n}</dt>
                <dd>
                  <Addr a={a} />
                </dd>
              </div>
            ))}
          </dl>
        </Row>
        <Row id="self" title="Check it without this site">
          <p>
            {hasGithub ? (
              <>
                The <a className="link" href={BRAND.github}>source</a> contains
              </>
            ) : (
              "The source will be public before the first deposit and contains"
            )}{" "}
            all tests and a script that compares a deployment with the code. The facts on this page are also at{" "}
            <a className="link" href="/api/proof">
              /api/proof
            </a>
            .
          </p>
        </Row>
      </div>
    </div>
  );
}
