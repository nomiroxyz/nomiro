import { decodeErrorResult, type Abi, type Hex } from "viem";
import { ALL_ERRORS } from "@/lib/abi";

/** Plain words for each refusal of our contracts. */
export const ERROR_WORDS: Record<string, string> = {
  BelowMinimum: "The amount is below the smallest deposit for this asset.",
  CapReached: "This pool has reached its launch cap. Try a smaller amount.",
  PrecommitmentUsed: "This note secret was already used. Scan your balance again, then retry.",
  NothingPublished: "No deposit has been approved yet, so private steps are not open.",
  IncorrectASPRoot: "The approved set changed while your proof was being made. Build the step again.",
  UnknownStateRoot: "The pool moved on since your proof was made. Build the step again.",
  NullifierAlreadySpent: "This note was already spent. Scan your balance again.",
  ContextMismatch: "The step does not match its proof, so the pool refused it.",
  InvalidProof: "The proof did not verify.",
  OnlyOriginalDepositor: "Only the note's exit address can use the exit right.",
  Expired: "The step expired. Build it again.",
  HealthTooLow: "The loan would end below the health you asked for, so nothing was done.",
  MoreThanCredit: "That is more than the collateral you put in from your private balance. Collateral somebody else added cannot become a private note.",
  NothingWithdrawn: "Nothing would be withdrawn.",
  FeeTooLarge: "The relay fee is larger than the amount.",
  BadIntentSignature: "The one-time key did not sign this step.",
  AuthorizationSpent: "Someone used this step's Morpho signatures first. Nothing was spent. Build it again with the stronger setting.",
  IntentAlreadyUsed: "This step was already carried out.",
};

/** The contract's refusal in plain words, or null when the data is not one of our errors. Used by the browser and the relayer. */
export function refusalWords(data: unknown): string | null {
  if (typeof data !== "string" || data.length < 10) return null;
  try {
    const d = decodeErrorResult({ abi: ALL_ERRORS as Abi, data: data as Hex });
    return ERROR_WORDS[d.errorName] ?? d.errorName;
  } catch {
    return null;
  }
}
