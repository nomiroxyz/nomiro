import { concatHex, encodeAbiParameters, getContractAddress, type Hex } from "viem";
import { ASSETS, EXTERNAL, MARKETS, PARAMS } from "@/config/contracts";

/*
 * The whole deployment as eleven transactions from one wallet. The pools, the vault and the flows contract name each other in
 * their constructors, so each address is computed from the wallet's nonce before anything is sent; the vault and the flows
 * contract check on chain that the prediction held and refuse to exist otherwise.
 */

export type Who = { deployer: Hex; nonce: number; owner: Hex; treasury: Hex; publisher: Hex };
export type Creation = Record<string, { code: string; sha256: string }>;
export type Deploy = { name: string; contract: string; data: Hex; args: Hex; address: Hex };

const A = { type: "address" };
const U = { type: "uint256" };
const AA = { type: "address[]" };
const UU = { type: "uint256[]" };
const enc = (types: { type: string }[], values: unknown[]) => encodeAbiParameters(types as never, values as never) as Hex;

export function plan(creation: Creation, who: Who): Deploy[] {
  const at = (i: number) => getContractAddress({ from: who.deployer, nonce: BigInt(who.nonce + i) });
  const P = 4; // first pool
  const [withdrawal, commitment, timelock, router] = [at(0), at(1), at(2), at(3)];
  const pools = ASSETS.map((_, i) => at(P + i));
  const vault = at(P + ASSETS.length);
  const flows = at(P + ASSETS.length + 1);
  const usdg = ASSETS[0].address;
  const steps: [string, string, Hex][] = [
    ["WithdrawalVerifier", "WithdrawalVerifier", "0x"],
    ["CommitmentVerifier", "CommitmentVerifier", "0x"],
    ["NomiroTimelock", "NomiroTimelock", enc([A], [who.owner])],
    ["NomiroFeeRouter", "NomiroFeeRouter", enc([A, A, A], [usdg, who.treasury, timelock])],
    ...ASSETS.map((a): [string, string, Hex] => [`Pool ${a.symbol}`, "PrivacyPoolComplex", enc([A, A, A, A], [vault, withdrawal, commitment, a.address])]),
    ["NomiroVault", "NomiroVault", enc([A, A, A, A, A, AA, UU, UU], [timelock, flows, who.publisher, withdrawal, commitment, pools, ASSETS.map((a) => a.cap), ASSETS.map((a) => a.min)])],
    ["NomiroFlows", "NomiroFlows", enc([A, A, A, A, U, A, A, { type: "bytes32[]" }], [vault, EXTERNAL.morpho, usdg, router, BigInt(PARAMS.borrowFeeBps), EXTERNAL.irm, EXTERNAL.oracleFactory, MARKETS.map((m) => m.id)])],
  ];
  return steps.map(([name, contract, args], i) => ({ name, contract, args, data: concatHex([creation[contract].code as Hex, args]), address: at(i) }));
}

/** The value to paste into DEPLOYED in src/config/contracts.ts. */
export function deployment(steps: Deploy[], fromBlock: number, deployTxs: string[]) {
  const of = (n: string) => steps.find((s) => s.name === n)!.address;
  return {
    vault: of("NomiroVault"),
    flows: of("NomiroFlows"),
    feeRouter: of("NomiroFeeRouter"),
    timelock: of("NomiroTimelock"),
    withdrawalVerifier: of("WithdrawalVerifier"),
    commitmentVerifier: of("CommitmentVerifier"),
    pools: Object.fromEntries(ASSETS.map((a) => [a.key, of(`Pool ${a.symbol}`)])),
    fromBlock,
    deployTxs,
  };
}
