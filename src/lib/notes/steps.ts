import { encodeAbiParameters, encodeFunctionData, keccak256, maxUint256, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { CHAIN } from "@/config/brand";
import { CONTRACTS, EXTERNAL } from "@/config/contracts";
import { FLOWS_ABI, POOL_ABI } from "@/lib/abi";
import { changeSecrets, contextOf, proofOf, treeOf, type Keys } from "@/lib/notes/crypto";
import type { Note } from "@/lib/notes/scan";

/*
 * Turns a loan step into one transaction: encodes the data the proof binds, signs it with the one-time key, signs the Morpho
 * authorisation on and off, and hands the circuit its inputs. Nothing is sent from here.
 */

const u = (name: string, type = "uint256") => ({ name, type });
const OPEN = [u("marketId", "bytes32"), u("oneTime", "address"), u("borrowAssets"), u("minHealth"), u("outPrecommitment"), u("outExit", "address"), u("relayFeeCollateral"), u("relayFeeUsdg"), u("deadline"), u("authNonce"), u("keepAuthorization", "bool")] as const;
const CLOSE = [u("marketId", "bytes32"), u("oneTime", "address"), u("repayAssets"), u("collateralAssets"), u("minHealth"), u("collateralPrecommitment"), u("collateralExit", "address"), u("changePrecommitment"), u("changeExit", "address"), u("relayFeeUsdg"), u("relayFeeCollateral"), u("deadline"), u("authNonce"), u("keepAuthorization", "bool")] as const;
const RELEASE = [u("marketId", "bytes32"), u("oneTime", "address"), u("collateralAssets"), u("minHealth"), u("outPrecommitment"), u("outExit", "address"), u("relayFeeCollateral"), u("deadline"), u("authNonce"), u("keepAuthorization", "bool")] as const;
const CASH = [u("recipient", "address"), u("relayFee"), u("deadline")] as const;

type Common = { marketId: Hex; oneTime: Hex; minHealth: bigint; deadline: bigint; authNonce: bigint; keepAuthorization: boolean };
export type OpenData = Common & { borrowAssets: bigint; outPrecommitment: bigint; outExit: Hex; relayFeeCollateral: bigint; relayFeeUsdg: bigint };
export type CloseData = Common & { repayAssets: bigint; collateralAssets: bigint; collateralPrecommitment: bigint; collateralExit: Hex; changePrecommitment: bigint; changeExit: Hex; relayFeeUsdg: bigint; relayFeeCollateral: bigint };
export type ReleaseData = Common & { collateralAssets: bigint; outPrecommitment: bigint; outExit: Hex; relayFeeCollateral: bigint };
export type CashOutData = { recipient: Hex; relayFee: bigint; deadline: bigint };
export const ALL = maxUint256;

const tuple = (components: readonly { name: string; type: string }[], value: object) => encodeAbiParameters([{ type: "tuple", components }] as never, [value] as never) as Hex;
export const encodeOpen = (d: OpenData) => tuple(OPEN, d);
export const encodeClose = (d: CloseData) => tuple(CLOSE, d);
export const encodeRelease = (d: ReleaseData) => tuple(RELEASE, d);
export const encodeCashOut = (d: CashOutData) => tuple(CASH, d);

type Sig = { v: number; r: Hex; s: Hex };
const split = (sig: Hex): Sig => ({ r: `0x${sig.slice(2, 66)}`, s: `0x${sig.slice(66, 130)}`, v: parseInt(sig.slice(130, 132), 16) });
export const NO_SIG: Sig = { v: 0, r: `0x${"0".repeat(64)}`, s: `0x${"0".repeat(64)}` };

export const signIntent = (who: PrivateKeyAccount, action: string, data: Hex, nullifierHash: bigint) =>
  who.signTypedData({
    domain: { name: "NomiroFlows", version: "1", chainId: CHAIN.id, verifyingContract: CONTRACTS.flows as Hex },
    types: { Intent: [u("action", "string"), u("dataHash", "bytes32"), u("nullifierHash")] },
    primaryType: "Intent",
    message: { action, dataHash: keccak256(data), nullifierHash },
  });

/** Morpho's own authorisation message (its domain has no name or version). */
export async function signAuthorization(who: PrivateKeyAccount, on: boolean, nonce: bigint, deadline: bigint) {
  const sig = await who.signTypedData({
    domain: { chainId: CHAIN.id, verifyingContract: EXTERNAL.morpho as Hex },
    types: { Authorization: [u("authorizer", "address"), u("authorized", "address"), u("isAuthorized", "bool"), u("nonce"), u("deadline")] },
    primaryType: "Authorization",
    message: { authorizer: who.address, authorized: CONTRACTS.flows as Hex, isAuthorized: on, nonce, deadline },
  });
  return split(sig);
}

/** On and off signatures for one step. With `keep` there is no switch-off signature in the transaction at all. */
export async function session(who: PrivateKeyAccount, nonce: bigint, deadline: bigint, keep: boolean) {
  return { grant: await signAuthorization(who, true, nonce, deadline), revoke: keep ? NO_SIG : await signAuthorization(who, false, nonce + 1n, deadline) };
}

/** Circuit inputs as decimal strings. */
export type Inputs = Record<string, string | string[]>;
const str = (o: Record<string, bigint | number | bigint[]>): Inputs => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : String(v)]));

export function withdrawInputs(keys: Keys, note: Note, withdrawn: bigint, context: bigint, leaves: bigint[], approved: bigint[]): Inputs {
  if (withdrawn <= 0n || withdrawn > note.value) throw new Error("The amount is larger than the note.");
  if (!note.approved) throw new Error("This note is not approved yet.");
  const state = proofOf(treeOf(leaves), note.commitment);
  const set = proofOf(treeOf(approved), note.label);
  const rest = changeSecrets(keys, note.label, note.used + 1);
  return str({
    withdrawnValue: withdrawn,
    stateRoot: state.root,
    stateTreeDepth: state.depth,
    ASPRoot: set.root,
    ASPTreeDepth: set.depth,
    context,
    label: note.label,
    existingValue: note.value,
    existingNullifier: note.secrets.nullifier,
    existingSecret: note.secrets.secret,
    newNullifier: rest.nullifier,
    newSecret: rest.secret,
    stateSiblings: state.siblings,
    stateIndex: state.index,
    ASPSiblings: set.siblings,
    ASPIndex: set.index,
  });
}
export const exitInputs = (note: Note): Inputs => str({ value: note.value, label: note.label, nullifier: note.secrets.nullifier, secret: note.secrets.secret });

export type Groth = { pi_a: string[]; pi_b: string[][]; pi_c: string[]; publicSignals: string[] };
const points = (g: Groth) => ({
  pA: [BigInt(g.pi_a[0]), BigInt(g.pi_a[1])] as const,
  pB: [[BigInt(g.pi_b[0][1]), BigInt(g.pi_b[0][0])], [BigInt(g.pi_b[1][1]), BigInt(g.pi_b[1][0])]] as const,
  pC: [BigInt(g.pi_c[0]), BigInt(g.pi_c[1])] as const,
  pubSignals: g.publicSignals.map(BigInt),
});
const proven = (data: Hex, g: Groth) => ({ withdrawal: { processooor: CONTRACTS.flows as Hex, data }, proof: points(g) });
export const contextFor = (data: Hex, scope: bigint) => contextOf(CONTRACTS.flows as Hex, data, scope);

type Session = Awaited<ReturnType<typeof session>>;
const call = (fn: string, args: unknown[]) => encodeFunctionData({ abi: FLOWS_ABI, functionName: fn, args } as never);
export const openCall = (data: Hex, g: Groth, intent: Hex, s: Session) => call("open", [proven(data, g), intent, s]);
export const closeCall = (data: Hex, g: Groth, intent: Hex, s: Session) => call("close", [proven(data, g), intent, s]);
export const releaseCall = (d: ReleaseData, intent: Hex, s: Session) => call("release", [d, intent, s]);
export const cashOutCall = (data: Hex, g: Groth, asset: Hex) => call("cashOut", [proven(data, g), asset]);
export const ragequitCall = (g: Groth) => encodeFunctionData({ abi: POOL_ABI, functionName: "ragequit", args: [points(g)] } as never);
