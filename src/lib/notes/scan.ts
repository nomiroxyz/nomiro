import { changeSecrets, commitmentOf, depositSecrets, exitAccount, flowSecrets, nullifierHashOf, oneTimeAccount, precommitmentOf, type Keys, type Secrets } from "@/lib/notes/crypto";

/*
 * Finds a visitor's notes by going through every public event of the pools. The whole list is fetched, so nobody learns which
 * entries a visitor looks for. Runs in a worker; also used by the tests.
 */

/** True when a precommitment was already published by anyone: never build a deposit or a step with it. */
export const isSeen = (events: Events, precommitment: bigint) => events.notes.some((n) => n[5] === precommitment.toString());

/** Public events as /api/events returns them. Numbers that can exceed 2^53 are decimal strings. */
export type Events = {
  block: number;
  /** [asset key, origin, exit address, label, value, precommitment, 1 when made by a loan step, block, tx] */
  notes: [string, string, string, string, string, string, 0 | 1, number, string][];
  /** Commitment leaves per pool, in tree order. */
  leaves: Record<string, string[]>;
  /** Approved labels, in tree order. */
  approved: string[];
  /** [asset key, value, spent nullifier hash, new commitment, tx] */
  spends: [string, string, string, string, string][];
  /** [asset key, label, tx] */
  exits: [string, string, string][];
};
export type Scopes = { key: string; scope: bigint }[];

export type Note = {
  asset: string;
  label: bigint;
  value: bigint;
  secrets: Secrets;
  commitment: bigint;
  /** How many times the note was already used in part. */
  used: number;
  approved: boolean;
  origin: string;
  exit: string;
  /** Set when the exit address was derived from the key: [loan, pool, index]. */
  exitPath: [number, number, number] | null;
  loan: number | null;
  block: number;
};
export type Scan = {
  notes: Note[];
  /** Notes that left through the exit right or were spent to zero. */
  gone: number;
  /** Value of notes whose later use could not be followed with this key. Never expected; shown instead of hidden. */
  unknown: number;
  /**
   * Notes somebody else made with a precommitment copied from this key's notes. They share a nullifier with the original, so
   * they are never listed, never counted and never spent, whatever they hold: using one would burn the original.
   */
  copies: number;
  /** Highest loan number seen, -1 when none. */
  lastLoan: number;
  /** Next free index per `${origin}:${asset}` for the visitor's own notes. */
  next: Record<string, number>;
  /** Other people's deposits of each asset with exactly the same amount, by label. */
  sameAmount: Record<string, number>;
  /** Approved, unspent-or-not deposits per asset: the set a private use hides in. */
  crowd: Record<string, number>;
};

/**
 * Indexes tried past the last one found, per payer and pool. The app never hands out an index further than MAX_AHEAD past the
 * last one on chain, so a key restored on another computer always reaches every note.
 */
export const GAP = 50;
export const MAX_AHEAD = 40;
/** Loan numbers tried past the last one found. */
export const LOAN_GAP = 20;

type Table = { at: number; pre: Map<string, { index: number; secrets: Secrets }> };
/** Derived secrets stay in this worker's memory between scans, so only the first scan derives them. */
const derived = new Map<string, Table>();

export function scan(keys: Keys, events: Events, scopes: Scopes, loansSeen: string[] = []): Scan {
  const scopeOf = new Map(scopes.map((s) => [s.key, s.scope]));
  const poolNo = new Map(scopes.map((s, i) => [s.key, i]));
  const seenLoan = new Set(loansSeen.map((a) => a.toLowerCase()));
  for (const n of events.notes) if (n[6] === 1) seenLoan.add(n[1].toLowerCase());

  // Which one-time addresses are ours.
  const loanOf = new Map<string, number>();
  let lastLoan = -1;
  for (let j = 0; j <= lastLoan + LOAN_GAP; j++) {
    const a = oneTimeAccount(keys, j).address.toLowerCase();
    if (seenLoan.has(a)) {
      loanOf.set(a, j);
      lastLoan = j;
    }
  }

  const approved = new Set(events.approved);
  const spent = new Map(events.spends.map((s) => [`${s[0]}:${s[2]}`, s]));
  const left = new Set(events.exits.map((x) => `${x[0]}:${x[1]}`));
  // Candidate precommitments per (origin, asset), grown while matches appear.
  const tables = derived;
  const next: Record<string, number> = {};
  const out: Note[] = [];
  let gone = 0;
  let unknown = 0;
  const own = new Set<string>();
  const others: string[] = [];
  const amounts = new Map<string, number>();
  const crowd: Record<string, number> = {};
  for (const n of events.notes) {
    const k = `${n[0]}:${n[4]}`;
    amounts.set(k, (amounts.get(k) ?? 0) + 1);
    if (approved.has(n[3])) crowd[n[0]] = (crowd[n[0]] ?? 0) + 1;
  }
  const sameAmount: Record<string, number> = {};

  for (const [asset, origin, exit, labelText, valueText, pre, fromFlows, block] of events.notes) {
    const scope = scopeOf.get(asset);
    if (scope === undefined) continue;
    const who = origin.toLowerCase();
    const loan = fromFlows ? loanOf.get(who) : undefined;
    if (fromFlows && loan === undefined) {
      others.push(`${asset}:${pre}`);
      continue;
    }
    const id = `${keys.nullifier}:${who}:${scope}:${fromFlows}`;
    let t = tables.get(id);
    if (!t) tables.set(id, (t = { at: 0, pre: new Map() }));
    const grow = (to: number) => {
      for (; t.at < to; t.at++) {
        const secrets = fromFlows ? flowSecrets(keys, who, scope, t.at) : depositSecrets(keys, who, scope, t.at);
        t.pre.set(precommitmentOf(secrets).toString(), { index: t.at, secrets });
      }
    };
    const nextKey = `${who}:${asset}`;
    grow((next[nextKey] ?? 0) + GAP);
    const hit = t.pre.get(pre);
    if (!hit) {
      others.push(`${asset}:${pre}`);
      continue;
    }
    own.add(pre);
    next[nextKey] = Math.max(next[nextKey] ?? 0, hit.index + 1);

    const label = BigInt(labelText);
    if (left.has(`${asset}:${labelText}`)) {
      gone++;
      continue;
    }
    let value = BigInt(valueText);
    let secrets = hit.secrets;
    let used = 0;
    let lost = false;
    for (;;) {
      const s = spent.get(`${asset}:${nullifierHashOf(secrets)}`);
      if (!s) break;
      value -= BigInt(s[1]);
      used++;
      secrets = changeSecrets(keys, label, used);
      if (commitmentOf(value, label, secrets).toString() !== s[3]) {
        lost = true;
        break;
      }
    }
    if (lost) {
      unknown++;
      continue;
    }
    if (value === 0n) {
      gone++;
      continue;
    }
    const pool = poolNo.get(asset)!;
    out.push({
      asset,
      label,
      value,
      secrets,
      commitment: commitmentOf(value, label, secrets),
      used,
      approved: approved.has(labelText),
      origin,
      exit,
      exitPath: loan !== undefined && exitAccount(keys, loan, pool, hit.index).address.toLowerCase() === exit.toLowerCase() ? [loan, pool, hit.index] : null,
      loan: loan ?? null,
      block,
    });
    sameAmount[labelText] = (amounts.get(`${asset}:${valueText}`) ?? 1) - 1;
  }
  // Same precommitment, other origin. The contract refuses a second note from the same origin, so every one of these is a copy.
  const copies = others.filter((x) => own.has(x.slice(x.indexOf(":") + 1))).length;
  return { notes: out, copies, gone, unknown, lastLoan, next, sameAmount, crowd };
}
