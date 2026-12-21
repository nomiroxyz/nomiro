"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, encodeFunctionData, http, keccak256, stringToHex, type Hex } from "viem";
import { useWallet } from "@/components/wallet/WalletProvider";
import { useLocalStore } from "@/components/wallet/useLocalStore";
import { CHAIN } from "@/config/brand";
import { ASSETS, CONTRACTS, DEPOSITS_CLOSED, depositsOpen, EXTERNAL, isDeployed, MARKETS, USDG, assetBy, type Asset } from "@/config/contracts";
import { storageKey } from "@/config/storage";
import { ERC20_ABI, MORPHO_ABI, ORACLE_ABI, POOL_ABI, VAULT_ABI } from "@/lib/abi";
import { read, readMany, waitForReceipt, type Read } from "@/lib/client";
import type { LoanTable } from "@/lib/types";
import { lock, parseBackup, unlock, type Backup } from "@/lib/notes/backup";
import { depositSecrets, exitAccount, flowSecrets, keysFrom, newSeed, nullifierHashOf, oneTimeAccount, precommitmentOf, type Keys } from "@/lib/notes/crypto";
import { debtOf, healthOf, payoff, type MarketState } from "@/lib/notes/loan";
import { isSeen, MAX_AHEAD, type Events, type Note, type Scan, type Scopes } from "@/lib/notes/scan";
import { ALL, cashOutCall, closeCall, contextFor, encodeCashOut, encodeClose, encodeOpen, encodeRelease, exitInputs, openCall, ragequitCall, releaseCall, session, signIntent, withdrawInputs, type CloseData, type OpenData, type ReleaseData } from "@/lib/notes/steps";
import { proveInWorker, scanInWorker } from "@/lib/notes/worker";

/*
 * Everything the loan page does. The key lives in memory while the page is open and encrypted in this browser's storage. Only
 * finished transactions leave the browser.
 *
 * Nothing here may ask for one of the visitor's one-time addresses, labels, nullifiers or relayed transactions by name: the relay
 * and its RPC provider could then tell which belong together. Positions and events are downloaded whole, the same for everyone,
 * and searched here; there is no fallback to single reads when a download fails. A step names its one address, alone, once.
 */

type AllEvents = Events & { loans: [string, string, number][] };
export type Quote = { address: Hex; fees: Record<"open" | "close" | "release" | "cashOut", number> };
export type Loan = {
  index: number;
  oneTime: Hex;
  market: string;
  marketId: Hex;
  /** Collateral from the private balance that is still there. Only this can be lent against here or become a note again. */
  collateral: bigint;
  /** Collateral somebody added on Morpho directly. It belongs to the one-time address and never becomes a note. */
  outside: bigint;
  debt: bigint;
  /** On Morpho, where all collateral counts. */
  health: bigint | null;
  state: MarketState;
  authorized: boolean;
  nonce: bigint;
};
export type Via = "relay" | "wallet";
export type Sender = { via: Via; keep: boolean };
export type Result = { hash: string; text: string };

const DEADLINE = 30 * 60;
const later = () => BigInt(Math.floor(Date.now() / 1000) + DEADLINE);
/** Fee paid to the relayer in an asset, from its dollar quote. Rounded up to a tenth of a cent so it does not stand out. */
export const feeIn = (usd6: number, price: bigint | null) => {
  const v = BigInt(Math.ceil(usd6 / 1000) * 1000);
  return price === null ? v : (v * 10n ** 36n) / price + 1n;
};

export function useNomiro() {
  const w = useWallet();
  const [stored, setStored] = useLocalStore<Backup | null>(storageKey("backup"), null);
  const [saved, setSaved] = useLocalStore<boolean>(storageKey("saved"), false);
  const [counters, setCounters] = useLocalStore<Record<string, number>>(storageKey("next"), {});
  const [keys, setKeys] = useState<Keys | null>(null);
  const [events, setEvents] = useState<AllEvents | null>(null);
  const [found, setFound] = useState<Scan | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [scopes, setScopes] = useState<Scopes>([]);
  const [states, setStates] = useState<Record<string, MarketState>>({});
  const [incomplete, setIncomplete] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [phase, setPhase] = useState("");
  const deployed = isDeployed();
  const open = depositsOpen();

  const refreshMarkets = useCallback(async () => {
    const r = await readMany(MARKETS.flatMap((m): Read[] => [{ to: EXTERNAL.morpho, abi: MORPHO_ABI, fn: "market", args: [m.id] }, { to: m.oracle, abi: ORACLE_ABI, fn: "price" }]));
    const next: Record<string, MarketState> = {};
    MARKETS.forEach((m, i) => {
      const s = r[i * 2] as readonly bigint[] | null;
      const price = r[i * 2 + 1] as bigint | null;
      if (s && price !== null) next[m.key] = { totalBorrowAssets: s[2], totalBorrowShares: s[3], price, lltv: BigInt(Math.round(m.lltv * 1e6)) * 10n ** 12n };
    });
    setStates(next);
    return next;
  }, []);

  /** A public dataset at least as new as the last step seen on chain, so a cached copy never shows an older state. */
  const floor = useRef(0);
  const dataset = useCallback(async <T extends { block: number }>(path: "/api/events" | "/api/loans"): Promise<T> => {
    for (let n = 0; ; n++) {
      const res = await fetch(path, { cache: "no-store" });
      const b = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
      if (!res.ok || typeof b?.block !== "number") throw new Error(b?.error ?? "The public loan data could not be read.");
      if (b.block >= floor.current) return b;
      if (n >= 10) throw new Error("The server's copy of the chain is behind. Scan again in a moment.");
      await new Promise((r) => setTimeout(r, 1_500));
    }
  }, []);

  const readLoans = useCallback(
    async (k: Keys, s: Scan) => {
      const [states, table] = await Promise.all([refreshMarkets(), dataset<LoanTable>("/api/loans")]);
      const mine = new Map(Array.from({ length: s.lastLoan + 1 }, (_, j) => [oneTimeAccount(k, j).address.toLowerCase(), j]));
      const out: Loan[] = [];
      for (const [id, a, all, shares, nonce, on, credit] of table.rows) {
        const index = mine.get(a.toLowerCase());
        const market = MARKETS.find((m) => m.id === id.toLowerCase());
        if (index === undefined || !market) continue;
        const state = states[market.key];
        if (!state) throw new Error("The market prices could not be read.");
        const total = BigInt(all);
        const collateral = BigInt(credit) < total ? BigInt(credit) : total;
        const debt = debtOf({ borrowShares: BigInt(shares), collateral: total }, state);
        out.push({ index, oneTime: a as Hex, market: market.key, marketId: market.id, collateral, outside: total - collateral, debt, health: healthOf(total, debt, state), state, nonce: BigInt(nonce), authorized: on === 1 });
      }
      out.sort((x, y) => x.index - y.index);
      setLoans(out);
      return out;
    },
    [refreshMarkets, dataset],
  );

  const loadEvents = useCallback(async () => {
    const e = await dataset<AllEvents>("/api/events");
    setEvents(e);
    return e;
  }, [dataset]);

  const busyScan = useRef(false);
  const rescan = useCallback(
    async (k: Keys | null = keys): Promise<{ events: AllEvents; scan: Scan; loans: Loan[] } | null> => {
      if (!k || !deployed) return null;
      busyScan.current = true;
      setScanning(true);
      setScanError("");
      try {
        let sc = scopes;
        if (!sc.length) {
          const r = await readMany(ASSETS.map((a) => ({ to: CONTRACTS.pools[a.key], abi: POOL_ABI, fn: "SCOPE" })));
          if (r.some((x) => x === null)) throw new Error("The pools could not be read.");
          sc = ASSETS.map((a, i) => ({ key: a.key, scope: r[i] as bigint }));
          setScopes(sc);
        }
        const e = await loadEvents();
        const s = await scanInWorker(k.seed, e, sc, e.loans.map((l) => l[1]));
        setFound(s);
        const l = await readLoans(k, s);
        // The list comes from our server; the chain says how long it must be.
        const sizes = (await readMany([...ASSETS.map((a) => ({ to: CONTRACTS.pools[a.key], abi: POOL_ABI, fn: "currentTreeSize" })), { to: CONTRACTS.vault, abi: VAULT_ABI, fn: "setSize" }])) as (bigint | null)[];
        const behind = ASSETS.some((a, i) => sizes[i] !== null && e.leaves[a.key].length < Number(sizes[i])) || (sizes[ASSETS.length] !== null && e.approved.length < Number(sizes[ASSETS.length]));
        setIncomplete(behind);
        return { events: e, scan: s, loans: l };
      } catch (err) {
        setScanError(err instanceof Error ? err.message : "The scan did not finish.");
        return null;
      } finally {
        busyScan.current = false;
        setScanning(false);
      }
    },
    [keys, deployed, scopes, loadEvents, readLoans],
  );

  const refreshQuote = useCallback(async () => {
    try {
      const r = await fetch("/api/relay", { cache: "no-store" });
      const q = (await r.json()) as Quote & { error?: string };
      if (!r.ok) {
        setQuote(null);
        setQuoteError(r.status === 502 ? "The relayer cannot be reached right now. This page keeps asking." : (q.error ?? "The relayer gave no answer."));
      } else {
        setQuote(q);
        setQuoteError("");
      }
    } catch {
      setQuote(null);
      setQuoteError("The relayer cannot be reached right now. This page keeps asking.");
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => {
      refreshMarkets().catch(() => undefined);
      if (deployed) refreshQuote();
    }, 0);
    return () => clearTimeout(first);
  }, [refreshMarkets, refreshQuote, deployed]);

  // The relayer's price follows gas. Ask again every minute, and every 8 s while there is none.
  const hasQuote = Boolean(quote);
  useEffect(() => {
    if (!deployed || phase) return;
    const t = setInterval(() => document.visibilityState === "visible" && refreshQuote(), hasQuote ? 60_000 : 8_000);
    return () => clearInterval(t);
  }, [deployed, phase, hasQuote, refreshQuote]);

  // While the page is open: read again every 30 s, so health and balances stay current.
  const again = useRef(rescan);
  useEffect(() => {
    again.current = rescan;
  });
  useEffect(() => {
    if (!keys || !deployed) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && !busyScan.current && !phase) again.current();
    }, 30_000);
    return () => clearInterval(t);
  }, [keys, deployed, phase]);

  // ------------------------------------------------------------------- key

  const start = useCallback(
    (k: Keys) => {
      setKeys(k);
      rescan(k);
    },
    [rescan],
  );
  const create = useCallback(
    async (pass: string) => {
      const seed = newSeed();
      const b = await lock(seed, pass);
      setSaved(false);
      setCounters({});
      setStored(b);
      start(keysFrom(seed));
    },
    [setStored, setSaved, setCounters, start],
  );
  const open_ = useCallback(
    async (pass: string) => {
      if (!stored) throw new Error("No key is stored in this browser.");
      start(keysFrom(await unlock(stored, pass)));
    },
    [stored, start],
  );
  const restore = useCallback(
    async (text: string, pass: string) => {
      const b = parseBackup(text);
      const k = keysFrom(await unlock(b, pass));
      setStored(b);
      setSaved(true);
      setCounters({});
      start(k);
    },
    [setStored, setSaved, setCounters, start],
  );
  /** Proves the visitor holds a working backup: the file itself, opened again with the passphrase. */
  const confirmBackup = useCallback(
    async (text: string, pass: string) => {
      const seed = await unlock(parseBackup(text), pass);
      if (!keys || seed !== keys.seed) throw new Error("This file belongs to another key.");
      setSaved(true);
    },
    [keys, setSaved],
  );
  const lockNow = useCallback(() => {
    setKeys(null);
    setFound(null);
    setLoans([]);
  }, []);
  const forget = useCallback(() => {
    lockNow();
    setStored(null);
    setSaved(false);
    setCounters({});
  }, [lockNow, setStored, setSaved, setCounters]);

  // -------------------------------------------------------------- note secrets

  const need = () => {
    if (!keys || !found || !events || !scopes.length) throw new Error("Wait until your balance is read.");
    if (!saved) throw new Error("Save the backup of your key first.");
    return { k: keys };
  };
  /**
   * Takes the next unused index for a note and writes it down before anything is sent, so it is never used twice. Skips a
   * precommitment that anyone already published. `undo` is called only when the wallet declined, because then nothing left
   * this browser.
   */
  const counter = (k: Keys, ...p: string[]) => keccak256(stringToHex([k.seed, ...p].join("/"))).slice(2, 34);
  const take = (k: Keys, e: AllEvents, s: Scan, kind: "deposit" | "flow", origin: string, asset: Asset) => {
    const who = origin.toLowerCase();
    const scope = scopes.find((x) => x.key === asset.key)!.scope;
    const id = counter(k, kind, who, asset.key);
    const base = s.next[`${who}:${asset.key}`] ?? 0;
    let index = Math.max(base, counters[id] ?? 0);
    const of = (i: number) => precommitmentOf(kind === "deposit" ? depositSecrets(k, who, scope, i) : flowSecrets(k, who, scope, i));
    while (isSeen(e, of(index))) index++;
    if (index - base >= MAX_AHEAD) throw new Error(`${MAX_AHEAD} steps from this address were started and never reached the chain. Wait for them, or use another wallet, so a restored key can still find every note.`);
    setCounters((c) => ({ ...c, [id]: index + 1 }));
    return { index, precommitment: of(index), undo: () => setCounters((c) => (c[id] === index + 1 ? { ...c, [id]: index } : c)) };
  };
  const takeLoan = (k: Keys, s: Scan) => {
    const id = counter(k, "loan");
    const j = Math.max(s.lastLoan + 1, counters[id] ?? 0);
    if (j - s.lastLoan > 18) throw new Error("Many loans were started and never reached the chain. Wait a little and scan again.");
    setCounters((c) => ({ ...c, [id]: j + 1 }));
    return j;
  };

  // ------------------------------------------------------------------ sending

  const finish = async (hash: string, text: string): Promise<Result & { loans: Loan[] }> => {
    setPhase("Reading your balance again");
    const r = await rescan();
    return { hash, text: r ? text : `${text} Your balance could not be read again yet; scan in a moment.`, loans: r?.loans ?? [] };
  };
  /** For a transaction of a wallet that is public anyway: its receipt. */
  const mined = async (hash: string) => {
    setPhase("Waiting for the block");
    const r = await waitForReceipt(hash);
    if (!r.ok) throw new Error("The transaction failed on chain. Nothing moved. Scan again before you retry.");
    floor.current = Math.max(floor.current, r.blockNumber);
  };
  /** For every other transaction: wait until it appears in the event list everyone downloads, instead of asking for it by hash. */
  const appeared = async (hash: string) => {
    setPhase("Waiting for the block");
    const until = Date.now() + 120_000;
    const h = hash.toLowerCase();
    while (Date.now() < until) {
      const e = await dataset<AllEvents>("/api/events").catch(() => null);
      if (e && (e.notes.some((x) => x[8].toLowerCase() === h) || e.spends.some((x) => x[4].toLowerCase() === h) || e.exits.some((x) => x[2].toLowerCase() === h))) {
        floor.current = Math.max(floor.current, e.block);
        return;
      }
      await new Promise((r) => setTimeout(r, 2_500));
    }
    throw new Error(`The step ${hash} has not appeared within two minutes. It may still land or it may have failed. Scan again before you retry.`);
  };
  const declined = (e: unknown) => e instanceof Error && /declined in the wallet/.test(e.message);

  async function send(data: Hex, how: Sender): Promise<string> {
    if (how.via === "wallet") {
      setPhase("Confirm in your wallet");
      const hash = await w.sendTransaction({ to: CONTRACTS.flows, data });
      await mined(hash);
      return hash;
    }
    if (!quote) throw new Error(quoteError || "No relayer is available.");
    setPhase("Sending through the relayer");
    const r = await fetch("/api/relay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ data }) });
    const b = (await r.json().catch(() => null)) as { hash?: string; error?: string } | null;
    if (!r.ok || !b?.hash) throw new Error(b?.error ?? "The relayer gave no answer.");
    await appeared(b.hash);
    return b.hash;
  }
  const run = async <T,>(f: () => Promise<T>) => {
    if (phase) throw new Error("Another step is running.");
    try {
      setPhase("Preparing");
      return await f();
    } finally {
      setPhase("");
    }
  };
  /** Fresh events right before a proof, so its trees match the chain. */
  const fresh = async () => {
    const r = await rescan();
    if (!r) throw new Error("The pools could not be read. Nothing was sent.");
    return r;
  };
  const prove = async (k: Keys, e: AllEvents, note: Note, amount: bigint, data: Hex) => {
    setPhase("Making the proof in your browser");
    const scope = scopes.find((x) => x.key === note.asset)!.scope;
    return proveInWorker("withdraw", withdrawInputs(k, note, amount, contextFor(data, scope), e.leaves[note.asset].map(BigInt), e.approved.map(BigInt)));
  };
  const same = (s: Scan, note: Note) => {
    const n = s.notes.find((x) => x.label === note.label);
    if (!n || n.commitment !== note.commitment) throw new Error("This note changed. Pick it again.");
    return n;
  };
  const nonceOf = (l: Loan[], who: string) => {
    const x = l.find((y) => y.oneTime.toLowerCase() === who.toLowerCase());
    if (!x) throw new Error("This loan is not in the public list yet. Scan again in a moment.");
    return x.nonce;
  };

  // -------------------------------------------------------------------- steps

  const deposit = (asset: Asset, amount: bigint) =>
    run(async () => {
      if (!open) throw new Error(DEPOSITS_CLOSED);
      const { k } = need();
      if (!w.address) throw new Error("Connect a wallet first.");
      const payer = w.address as Hex;
      const now = await fresh();
      const allowance = await read<bigint>({ to: asset.address, abi: ERC20_ABI, fn: "allowance", args: [payer, CONTRACTS.vault] });
      if (allowance < amount) {
        setPhase(`Allow ${asset.symbol} in your wallet (1 of 2)`);
        const h = await w.sendTransaction({ to: asset.address, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [CONTRACTS.vault as Hex, amount] }) });
        const r = await waitForReceipt(h);
        if (!r.ok) throw new Error("The allowance failed on chain. Nothing was deposited.");
      }
      const note = take(k, now.events, now.scan, "deposit", payer, asset);
      setPhase(`Confirm the deposit in your wallet${allowance < amount ? " (2 of 2)" : ""}`);
      let hash: string;
      try {
        hash = await w.sendTransaction({ to: CONTRACTS.vault, data: encodeFunctionData({ abi: VAULT_ABI, functionName: "deposit", args: [asset.address, amount, note.precommitment] }) });
      } catch (e) {
        if (declined(e)) note.undo();
        throw e;
      }
      await mined(hash);
      return finish(hash, "Deposited. The note can be used once it is approved, usually within minutes of the next publication.");
    });

  const borrow = (o: { note: Note; amount: bigint; borrowAssets: bigint; loan: Loan | null; market: string; minHealth: bigint }, how: Sender) =>
    run(async () => {
      // Adding collateral protects a loan that exists, so it is never refused.
      if (!open && (!o.loan || o.borrowAssets > 0n)) throw new Error(DEPOSITS_CLOSED);
      const { k } = need();
      const now = await fresh();
      const note = same(now.scan, o.note);
      const market = MARKETS.find((m) => m.key === o.market)!;
      const j = o.loan ? o.loan.index : takeLoan(k, now.scan);
      const who = oneTimeAccount(k, j);
      const out = take(k, now.events, now.scan, "flow", who.address, USDG);
      const fee = how.via === "relay" && quote ? quote.fees.open : 0;
      const price = states[o.market]?.price ?? null;
      const deadline = later();
      const authNonce = o.loan ? nonceOf(now.loans, who.address) : 0n;
      const d: OpenData = {
        marketId: market.id,
        oneTime: who.address,
        borrowAssets: o.borrowAssets,
        minHealth: o.borrowAssets === 0n && !o.loan?.debt ? 0n : o.minHealth,
        outPrecommitment: out.precommitment,
        outExit: exitAccount(k, j, 0, out.index).address,
        relayFeeCollateral: fee && o.borrowAssets === 0n ? feeIn(fee, price) : 0n,
        relayFeeUsdg: fee && o.borrowAssets !== 0n ? feeIn(fee, null) : 0n,
        deadline,
        authNonce,
        keepAuthorization: how.keep,
      };
      const data = encodeOpen(d);
      const g = await prove(k, now.events, note, o.amount, data);
      const intent = await signIntent(who, "open", data, nullifierHashOf(note.secrets));
      return finish(await send(openCall(data, g, intent, await session(who, authNonce, deadline, how.keep)), how), o.borrowAssets === 0n ? "Collateral added." : "Loan opened. The USDG is a new private note; it can be used once it is approved.");
    });

  const repay = (o: { note: Note; loan: Loan; amount: bigint | "all"; collateral: boolean }, how: Sender) =>
    run(async () => {
      const { k } = need();
      const now = await fresh();
      const note = same(now.scan, o.note);
      const who = oneTimeAccount(k, o.loan.index);
      const asset = assetBy(o.loan.market)!;
      const fee = how.via === "relay" && quote ? feeIn(quote.fees.close, null) : 0n;
      const all = o.amount === "all";
      const spend = (all ? payoff(o.loan.debt, 0.5) : (o.amount as bigint)) + fee;
      const back = take(k, now.events, now.scan, "flow", who.address, asset);
      const rest = take(k, now.events, now.scan, "flow", who.address, USDG);
      const deadline = later();
      const authNonce = nonceOf(now.loans, who.address);
      const d: CloseData = {
        marketId: o.loan.marketId,
        oneTime: who.address,
        repayAssets: all ? 0n : (o.amount as bigint),
        collateralAssets: o.collateral ? ALL : 0n,
        minHealth: 0n,
        collateralPrecommitment: back.precommitment,
        collateralExit: exitAccount(k, o.loan.index, ASSETS.indexOf(asset), back.index).address,
        changePrecommitment: rest.precommitment,
        changeExit: exitAccount(k, o.loan.index, 0, rest.index).address,
        relayFeeUsdg: fee,
        relayFeeCollateral: 0n,
        deadline,
        authNonce,
        keepAuthorization: how.keep,
      };
      const data = encodeClose(d);
      const g = await prove(k, now.events, note, spend, data);
      const intent = await signIntent(who, "close", data, nullifierHashOf(note.secrets));
      const r = await finish(await send(closeCall(data, g, intent, await session(who, authNonce, deadline, how.keep)), how), o.collateral ? "Repaid. The collateral is a private note again." : "Repaid.");
      if (o.collateral && r.loans.some((l) => l.index === o.loan.index && l.market === o.loan.market && l.collateral > 0n))
        return { ...r, text: "The debt is repaid, but somebody used the step's Morpho signatures first, so the collateral is still in the position. Take it out below with the stronger setting on." };
      return r;
    });

  const release = (o: { loan: Loan; amount: bigint | "all"; minHealth: bigint }, how: Sender) =>
    run(async () => {
      const { k } = need();
      const now = await fresh();
      const who = oneTimeAccount(k, o.loan.index);
      const asset = assetBy(o.loan.market)!;
      const out = take(k, now.events, now.scan, "flow", who.address, asset);
      const deadline = later();
      const authNonce = nonceOf(now.loans, who.address);
      const d: ReleaseData = {
        marketId: o.loan.marketId,
        oneTime: who.address,
        collateralAssets: o.amount === "all" ? ALL : o.amount,
        minHealth: o.loan.debt === 0n ? 0n : o.minHealth,
        outPrecommitment: out.precommitment,
        outExit: exitAccount(k, o.loan.index, ASSETS.indexOf(asset), out.index).address,
        relayFeeCollateral: how.via === "relay" && quote ? feeIn(quote.fees.release, o.loan.state.price) : 0n,
        deadline,
        authNonce,
        keepAuthorization: how.keep,
      };
      const intent = await signIntent(who, "release", encodeRelease(d), 0n);
      return finish(await send(releaseCall(d, intent, await session(who, authNonce, deadline, how.keep)), how), "Collateral taken out. It is a private note again.");
    });

  const cashOut = (o: { note: Note; amount: bigint; recipient: Hex }, how: Sender) =>
    run(async () => {
      const { k } = need();
      const now = await fresh();
      const note = same(now.scan, o.note);
      const asset = assetBy(note.asset)!;
      const price = asset.key === "usdg" ? null : (states[asset.key]?.price ?? null);
      const data = encodeCashOut({ recipient: o.recipient, relayFee: how.via === "relay" && quote ? feeIn(quote.fees.cashOut, price) : 0n, deadline: later() });
      const g = await prove(k, now.events, note, o.amount, data);
      return finish(await send(cashOutCall(data, g, asset.address), how), "Sent.");
    });

  /** The exit right: the note's exit address takes the whole note out in public. Needs no approval, no relayer and no site. */
  const leave = (note: Note) =>
    run(async () => {
      if (!keys) throw new Error("Open your key first.");
      const asset = assetBy(note.asset)!;
      const pool = CONTRACTS.pools[asset.key] as Hex;
      setPhase("Making the proof in your browser");
      const data = ragequitCall(await proveInWorker("commitment", exitInputs(note)));
      if (!note.exitPath) {
        if (w.address?.toLowerCase() !== note.exit.toLowerCase()) throw new Error(`Connect ${note.exit}. Only the address that deposited can use the exit right.`);
        setPhase("Confirm in your wallet");
        const hash = await w.sendTransaction({ to: pool, data });
        await mined(hash);
        return finish(hash, "Taken out to your wallet, in public.");
      }
      // Derived exit address: its key is made from yours, so this page signs. It needs a little ETH for gas first.
      const account = exitAccount(keys, ...note.exitPath);
      setPhase("Sending from the exit address");
      const client = createWalletClient({ account, chain: { id: CHAIN.id, name: CHAIN.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [CHAIN.rpc] } } }, transport: http(CHAIN.rpc) });
      const hash = await client.sendTransaction({ to: pool, data });
      await appeared(hash);
      return finish(hash, `Taken out to ${account.address}, in public. Export that key under Backup to move it on.`);
    });

  // Keeps health visible to the browser's own notifications when the visitor allowed them.
  const low = useMemo(() => loans.filter((l) => l.health !== null && l.health < 1_150_000_000_000_000_000n), [loans]);
  const told = useRef("");
  useEffect(() => {
    const id = low.map((l) => l.oneTime).join();
    if (!id || id === told.current) return;
    told.current = id;
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("NOMIRO: a loan is close to liquidation", { body: "Add collateral or repay part of it." });
  }, [low]);

  return { w, deployed, open, stored, saved, keys, events, found, loans, low, states, quote, quoteError, incomplete, scanning, scanError, phase, create, unlock: open_, restore, confirmBackup, lockNow, forget, rescan: () => rescan(), refreshQuote, deposit, borrow, repay, release, cashOut, leave };
}
export type Nomiro = ReturnType<typeof useNomiro>;

