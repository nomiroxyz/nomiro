"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { explorerAddress, explorerTx, isAddress, shortAddress } from "@/config/brand";
import { ASSETS, DEPOSITS_CLOSED, MARKETS, PARAMS, USDG, assetBy } from "@/config/contracts";
import { ERC20_ABI } from "@/lib/abi";
import { explain, read } from "@/lib/client";
import { parseUnits, pct, units, usd } from "@/lib/format";
import { MIN_PASS } from "@/lib/notes/backup";
import { exitKey, oneTimeKey } from "@/lib/notes/crypto";
import { healthOf, healthText, liquidationPrice, maxDebt, payoff, WAD } from "@/lib/notes/loan";
import type { Note } from "@/lib/notes/scan";
import { useWalletModal } from "@/components/wallet/WalletButton";
import { feeIn, useNomiro, type Loan, type Nomiro, type Result, type Sender } from "@/components/loan/useNomiro";

const TABS = [
  ["balance", "Private balance"],
  ["open", "Open a loan"],
  ["repay", "Your loans"],
  ["cash", "Cash out"],
  ["backup", "Key and backup"],
] as const;
type Tab = (typeof TABS)[number][0];
const fromHash = (): Tab => {
  const h = window.location.hash.slice(1);
  return TABS.some(([t]) => t === h) ? (h as Tab) : "open";
};
const sym = (key: string) => assetBy(key)!.symbol;
const show = (v: bigint, key: string) => `${units(v, assetBy(key)!.decimals, key === "usdg" ? 2 : 6)} ${sym(key)}`;

export function LoanApp() {
  const n = useNomiro();
  const modal = useWalletModal();
  const [tab, setTab] = useState<Tab>("open");
  const [error, setError] = useState("");
  const [done, setDone] = useState<Result | null>(null);
  useEffect(() => {
    const on = () => setTab(fromHash());
    const first = setTimeout(on, 0);
    window.addEventListener("hashchange", on);
    return () => {
      clearTimeout(first);
      window.removeEventListener("hashchange", on);
    };
  }, []);
  const act = async (f: () => Promise<Result | void>) => {
    setError("");
    setDone(null);
    try {
      const r = await f();
      if (r) setDone(r);
    } catch (e) {
      setError(explain(e));
    }
  };
  const go = (t: Tab) => {
    setTab(t);
    setError("");
    setDone(null);
    window.history.replaceState(null, "", `#${t}`);
  };
  const P = { n, act };
  const ready = n.keys && n.saved;
  return (
    <div className="app mt-14">
      <div className="min-w-0">
        {!n.deployed ? (
          <p className="note note-warn mb-6" data-testid="not-deployed">
            The contracts are not deployed yet, so nothing can be deposited or borrowed. You can already make a key, save its backup and work out a loan with real market prices.
          </p>
        ) : !n.open ? (
          <p className="note note-warn mb-6" data-testid="deposits-closed">
            {DEPOSITS_CLOSED} You can already make a key, save its backup and work out a loan with real market prices.
          </p>
        ) : null}
        {n.low.length ? (
          <p className="note note-bad mb-6" role="alert" data-testid="low-health">
            {n.low.length === 1 ? "A loan is" : `${n.low.length} loans are`} close to liquidation ({n.low.map((l) => `${sym(l.market)} ${healthText(l.health)}`).join(", ")}). Add collateral or repay a part.
          </p>
        ) : null}
        <div className="tabs" role="tablist" aria-label="Loan steps">
          {TABS.map(([t, label]) => (
            <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls="loan-panel" onClick={() => go(t)} data-testid={`tab-${t}`}>
              {label}
            </button>
          ))}
        </div>
        <section id="loan-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="box mt-4">
          {tab === "backup" || !ready ? (
            <KeyPanel {...P} why={tab !== "backup" && tab !== "open"} />
          ) : tab === "balance" ? (
            <Balance {...P} connect={modal.open} />
          ) : tab === "repay" ? (
            <Loans {...P} />
          ) : tab === "cash" ? (
            <CashOut {...P} />
          ) : null}
          {tab === "open" ? (
            <div className={ready ? "" : "mt-10 border-t border-line pt-8"}>
              <Open {...P} ready={Boolean(ready)} go={go} />
            </div>
          ) : null}
          <div aria-live="polite">
            {n.phase ? (
              <p className="note mt-6" data-testid="phase">
                {n.phase}…
              </p>
            ) : null}
            {error ? (
              <p className="note note-bad mt-6" role="alert" data-testid="error">
                {error}
              </p>
            ) : null}
            {done ? (
              <p className="note note-good mt-6" data-testid="done">
                {done.text}{" "}
                <a className="link" href={explorerTx(done.hash)} target="_blank" rel="noreferrer">
                  See the transaction
                </a>
              </p>
            ) : null}
          </div>
        </section>
      </div>
      <Side n={n} />
    </div>
  );
}
type P = { n: Nomiro; act: (f: () => Promise<Result | void>) => Promise<void> };

// --------------------------------------------------------------------- key

function download(text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = "nomiro-backup.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5_000);
}

function FileField({ label, onText, id }: { label: string; onText: (t: string) => void; id: string }) {
  const [name, setName] = useState("");
  return (
    <div>
      <label htmlFor={id} className="btn btn-grey btn-sm cursor-pointer focus-within:outline-2">
        {name || label}
        <input
          id={id}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          data-testid={id}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f || f.size > 4_000) return setName(f ? "That file is too large" : "");
            setName(f.name);
            onText(await f.text());
          }}
        />
      </label>
    </div>
  );
}
const Pass = ({ value, set, label, id, fresh = false }: { value: string; set: (v: string) => void; label: string; id: string; fresh?: boolean }) => (
  <label className="block">
    <span className="small text-muted">{label}</span>
    <input className="text-input mt-1" type="password" autoComplete={fresh ? "new-password" : "current-password"} value={value} onChange={(e) => set(e.target.value)} data-testid={id} />
  </label>
);

function KeyPanel({ n, act, why }: P & { why: boolean }) {
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [file, setFile] = useState("");
  const [other, setOther] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drop, setDrop] = useState(false);
  const [reveal, setReveal] = useState("");
  const go = async (f: () => Promise<void>) => {
    setBusy(true);
    await act(f);
    setBusy(false);
  };
  const clear = () => {
    setPass("");
    setAgain("");
    setFile("");
  };

  if (!n.stored || other)
    return (
      <div className="grid gap-5" data-testid="key-new">
        <h2 className="h3">{other ? "Restore a key from its backup" : "Make your key"}</h2>
        <p className="body max-w-[560px]">
          {other
            ? "Choose the backup file and enter its passphrase. Your notes and loans are found again from the chain."
            : "One key holds your private balance and signs every loan. It is made in this browser and encrypted with your passphrase. If you lose the key or the passphrase, your deposits and collateral are gone, and nobody can bring them back."}
        </p>
        {other ? <FileField id="restore-file" label="Choose the backup file" onText={setFile} /> : null}
        <div className="grid gap-4 md:grid-cols-2">
          <Pass id="pass" label={other ? "Passphrase" : `Passphrase, at least ${MIN_PASS} characters`} value={pass} set={setPass} fresh={!other} />
          {other ? null : <Pass id="pass-again" label="Passphrase again" value={again} set={setAgain} fresh />}
        </div>
        <div className="flex flex-wrap gap-2">
          {other ? (
            <button type="button" className="btn btn-black btn-sm" disabled={busy || !file || !pass} data-testid="restore" onClick={() => go(() => n.restore(file, pass).then(clear).then(() => setOther(false)))}>
              Restore
            </button>
          ) : (
            <button type="button" className="btn btn-black btn-sm" disabled={busy || pass.length < MIN_PASS || pass !== again} data-testid="make-key" onClick={() => go(() => n.create(pass).then(clear))}>
              {busy ? "Encrypting" : "Make the key"}
            </button>
          )}
          <button type="button" className="btn btn-grey btn-sm" data-testid="toggle-restore" onClick={() => (clear(), setOther(!other))}>
            {other ? "Back" : "I have a backup"}
          </button>
        </div>
      </div>
    );

  if (!n.keys)
    return (
      <form
        className="grid gap-5"
        data-testid="key-locked"
        onSubmit={(e) => {
          e.preventDefault();
          go(() => n.unlock(pass).then(clear));
        }}
      >
        <h2 className="h3">Open your key</h2>
        <p className="body max-w-[560px]">{why ? "This part needs your key. It" : "The key"} is stored encrypted in this browser. The passphrase never leaves this page.</p>
        <div className="max-w-[340px]">
          <Pass id="unlock-pass" label="Passphrase" value={pass} set={setPass} />
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-black btn-sm" disabled={busy || !pass} data-testid="unlock">
            {busy ? "Opening" : "Open"}
          </button>
          <button type="button" className="btn btn-grey btn-sm" onClick={() => (clear(), setOther(true))}>
            Use another backup
          </button>
        </div>
      </form>
    );

  if (!n.saved)
    return (
      <div className="grid gap-5" data-testid="key-unsaved">
        <h2 className="h3">Save the backup before anything else</h2>
        <p className="body max-w-[560px]">Download the encrypted file and keep it outside this computer. Then open it here once with your passphrase, so you know it works. Deposits stay off until you do.</p>
        <div>
          <button type="button" className="btn btn-black btn-sm" onClick={() => download(JSON.stringify(n.stored))} data-testid="download">
            Download the backup
          </button>
        </div>
        <div className="grid items-end gap-4 md:grid-cols-[auto_minmax(0,1fr)_auto]">
          <FileField id="check-file" label="Choose the saved file" onText={setFile} />
          <Pass id="check-pass" label="Passphrase" value={pass} set={setPass} />
          <button type="button" className="btn btn-grey btn-sm" disabled={busy || !file || !pass} data-testid="check-backup" onClick={() => go(() => n.confirmBackup(file, pass).then(clear))}>
            Check it
          </button>
        </div>
      </div>
    );

  const keys = n.keys;
  const derived = (n.found?.notes ?? []).filter((x) => x.exitPath);
  return (
    <div className="grid gap-6" data-testid="key-open">
      <div>
        <h2 className="h3">Your key is open</h2>
        <p className="body mt-3 max-w-[560px]">The backup covers every note and loan this key ever makes, also later ones. You do not need a new file after each step.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-black btn-sm" onClick={() => download(JSON.stringify(n.stored))}>
          Download the backup again
        </button>
        <button type="button" className="btn btn-grey btn-sm" onClick={n.lockNow} data-testid="lock">
          Lock
        </button>
      </div>
      <details>
        <summary className="cursor-pointer">Export a private key</summary>
        <p className="small mt-3 max-w-[560px] text-muted">A loan address can manage its position on Morpho Blue directly with its own key, without this site. An exit address can use the exit right. Whoever sees a key controls that address.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {[...new Map(n.loans.map((l) => [l.index, l])).values()].map((l) => (
            <button key={l.index} type="button" className="btn btn-grey btn-sm" onClick={() => setReveal(`${l.oneTime}\n${oneTimeKey(keys, l.index)}`)}>
              Loan address {shortAddress(l.oneTime)}
            </button>
          ))}
          {derived.map((x) => (
            <button key={x.exit} type="button" className="btn btn-grey btn-sm" onClick={() => setReveal(`${x.exit}\n${exitKey(keys, ...x.exitPath!)}`)}>
              Exit address {shortAddress(x.exit)}
            </button>
          ))}
          {!n.loans.length && !derived.length ? <span className="small text-muted">No loan or exit address yet.</span> : null}
        </div>
        {reveal ? <pre className="note mono mt-4 whitespace-pre-wrap">{reveal}</pre> : null}
      </details>
      <details>
        <summary className="cursor-pointer">Remove the key from this browser</summary>
        <label className="small mt-4 flex items-start gap-3">
          <input type="checkbox" checked={drop} onChange={(e) => setDrop(e.target.checked)} className="mt-1" /> I have the backup file and its passphrase. Without both, everything under this key is lost.
        </label>
        <button type="button" className="btn btn-grey btn-sm mt-4" disabled={!drop} onClick={n.forget}>
          Remove
        </button>
      </details>
    </div>
  );
}

// ----------------------------------------------------------------- pieces

function Amount({ label, value, set, unit, max, id, hint }: { label: string; value: string; set: (v: string) => void; unit: string; max?: string; id: string; hint?: React.ReactNode }) {
  return (
    <div>
      <div className="field">
        <div className="min-w-0 flex-1">
          <label htmlFor={id}>{label}</label>
          <input id={id} inputMode="decimal" autoComplete="off" placeholder="0" value={value} onChange={(e) => set(e.target.value.replace(",", "."))} data-testid={id} className="w-full" />
        </div>
        {max ? (
          <button type="button" className="text-[13px] text-muted hover:text-black" onClick={() => set(max)}>
            Max
          </button>
        ) : null}
        <span className="text-[14px]">{unit}</span>
      </div>
      {hint ? <p className="small mt-2 text-muted">{hint}</p> : null}
    </div>
  );
}

const age = (n: Note) => (n.loan === null ? "deposit" : `loan ${n.loan + 1}`);
function NotePick({ notes, value, set, id }: { notes: Note[]; value: string; set: (v: string) => void; id: string }) {
  return (
    <label className="block">
      <span className="small text-muted">Pay from this note</span>
      <select className="text-input mt-1" value={value} onChange={(e) => set(e.target.value)} data-testid={id}>
        {notes.map((x) => (
          <option key={String(x.label)} value={String(x.label)}>
            {show(x.value, x.asset)}, from {age(x)}
          </option>
        ))}
      </select>
    </label>
  );
}
const pick = (notes: Note[], label: string) => notes.find((x) => String(x.label) === label) ?? notes[0];

/** Who sends the transaction, and the setting for a step somebody blocked. */
function How({ n, how, set, step, keep = true }: { n: Nomiro; how: Sender; set: (h: Sender) => void; step: keyof NonNullable<Nomiro["quote"]>["fees"]; keep?: boolean }) {
  const payers = new Set((n.found?.notes ?? []).filter((x) => x.loan === null).map((x) => x.origin.toLowerCase()));
  const linked = n.w.address && payers.has(n.w.address.toLowerCase());
  return (
    <fieldset className="grid gap-3 border-t border-line pt-5">
      <legend className="sr-only">Who sends it</legend>
      <div className="pick">
        <button type="button" aria-pressed={how.via === "relay"} onClick={() => set({ ...how, via: "relay" })} data-testid="via-relay">
          Relayer{n.quote ? `, ${usd(n.quote.fees[step] / 1e6, 3)}` : ""}
        </button>
        <button type="button" aria-pressed={how.via === "wallet"} onClick={() => set({ ...how, via: "wallet" })} data-testid="via-wallet">
          {n.w.address ? `My wallet ${shortAddress(n.w.address)}` : "My connected wallet"}
        </button>
      </div>
      {how.via === "relay" ? (
        <p className="small text-muted">{n.quote ? "It pays the gas and takes its fee from this step. It cannot change any amount or address." : n.quoteError || "Asking the relayer for its price."}</p>
      ) : (
        <p className={linked ? "note note-bad" : "note note-warn"} data-testid="link-warning">
          {linked ? "This wallet made one of your deposits. Sending from it ties the loan to it in public, which is what NOMIRO is meant to avoid." : "Everyone will see that this wallet sent the step. Use one that has nothing to do with your deposits."}
        </p>
      )}
      {keep ? (
        <details>
          <summary className="small cursor-pointer text-muted">A step was blocked before?</summary>
          <label className="small mt-3 flex items-start gap-3">
            <input type="checkbox" checked={how.keep} onChange={(e) => set({ ...how, keep: e.target.checked })} className="mt-1" data-testid="keep" />
            <span>Leave the Morpho permission on after this step. Somebody who sees a step early can use up its signatures; with this on there is nothing to use against it. NomiroFlows still needs your signature for everything. Your next step without this setting turns the permission off.</span>
          </label>
        </details>
      ) : null}
    </fieldset>
  );
}
const useHow = (n: Nomiro) => {
  const [how, set] = useState<Sender | null>(null);
  return [how ?? { via: n.quote || !n.quoteError ? "relay" : "wallet", keep: false }, set] as const;
};
const canSend = (n: Nomiro, how: Sender) => !n.phase && (how.via === "relay" ? Boolean(n.quote) : Boolean(n.w.address && n.w.onChain));

// ---------------------------------------------------------------- balance

function Balance({ n, act, connect }: P & { connect: () => void }) {
  const [key, setKey] = useState("nvda");
  const [text, setText] = useState("");
  const asset = assetBy(key)!;
  const amount = parseUnits(text, asset.decimals);
  const [held, setHeld] = useState<{ id: string; v: bigint } | null>(null);
  const id = `${n.w.address}:${key}:${n.phase === "" ? 1 : 0}`;
  useEffect(() => {
    if (!n.w.address) return;
    let off = false;
    read<bigint>({ to: asset.address, abi: ERC20_ABI, fn: "balanceOf", args: [n.w.address] }).then((v) => !off && setHeld({ id, v }), () => undefined);
    return () => {
      off = true;
    };
  }, [asset.address, n.w.address, id]);
  const have = held?.id === id ? held.v : null;
  const same = amount === null ? 0 : (n.events?.notes ?? []).filter((x) => x[0] === key && x[4] === String(amount)).length;
  const problem = amount === null || amount === 0n ? "" : amount < asset.min ? `The smallest deposit is ${show(asset.min, key)}.` : have !== null && amount > have ? `This wallet holds ${show(have, key)}.` : "";
  const notes = n.found?.notes ?? [];
  return (
    <div className="grid gap-8">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="h3">Your notes</h2>
          <button type="button" className="btn btn-grey btn-sm" onClick={() => act(async () => void (await n.rescan()))} disabled={n.scanning || Boolean(n.phase)} data-testid="scan">
            {n.scanning ? "Scanning" : "Scan again"}
          </button>
        </div>
        {n.scanError ? <p className="note note-bad mt-4">{n.scanError}</p> : null}
        {n.incomplete ? <p className="note note-warn mt-4">The event list is shorter than the chain says, so a note may be missing here. Scan again in a moment.</p> : null}
        {n.found?.unknown ? <p className="note note-warn mt-4">{n.found.unknown} note(s) were used in a way this key cannot follow. They are not shown.</p> : null}
        {n.found?.copies ? (
          <p className="note mt-4" data-testid="copies">
            Somebody copied the public code of your deposit {n.found.copies === 1 ? "once" : `${n.found.copies} times`}. Your note is not affected and the copies are left out.
          </p>
        ) : null}
        <div className="mt-4 grid gap-2" data-testid="notes">
          {notes.map((x) => (
            <NoteRow key={String(x.label)} n={n} x={x} act={act} />
          ))}
          {!notes.length ? <p className="body">{n.scanning || !n.found ? (n.deployed ? "Reading every pool event in your browser." : "Nothing to read until the pools are deployed.") : (n.open ? "No notes yet. Make a deposit below." : "No notes yet.")}</p> : null}
        </div>
      </div>
      <form
        className="grid gap-5 border-t border-line pt-8"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => n.deposit(asset, amount!).then((r) => (setText(""), r)));
        }}
      >
        <h2 className="h3">Deposit</h2>
        <div className="pick" role="group" aria-label="Asset">
          {ASSETS.map((a) => (
            <button key={a.key} type="button" aria-pressed={key === a.key} onClick={() => setKey(a.key)} data-testid={`asset-${a.key}`}>
              <img src={`/tokens/${a.key}.webp`} alt="" width={20} height={20} className="rounded-full" /> {a.symbol}
            </button>
          ))}
        </div>
        <Amount id="deposit-amount" label="Amount" value={text} set={setText} unit={asset.symbol} max={have ? units(have, asset.decimals, asset.decimals).replace(/,/g, "") : undefined} hint={problem || (have !== null ? `This wallet holds ${show(have, key)}.` : undefined)} />
        {amount !== null && amount > 0n && n.events ? (
          <p className={same < 3 ? "note note-warn" : "note"} data-testid="crowd">
            {same === 0 ? "Nobody else has deposited exactly this amount, so it is easy to recognise later." : `${same} other deposit${same === 1 ? " has" : "s have"} exactly this amount.`} Round amounts that others use, and time between steps, make guessing harder.
          </p>
        ) : null}
        <p className="small text-muted">
          The deposit, its amount, its time and your wallet are public. Only the later use is not tied to it. New deposits wait for approval; a payer on the screening list is not approved and can only take the deposit back with the exit right.
        </p>
        <div>
          {n.w.address ? (
            <button type="submit" className="btn btn-black" disabled={!n.deployed || !n.open || Boolean(n.phase) || !n.found || !amount || Boolean(problem) || !n.w.onChain} data-testid="deposit">
              {n.deployed && !n.open ? "Deposits are not open yet" : n.w.onChain ? "Deposit" : "Switch to Robinhood Chain first"}
            </button>
          ) : (
            <button type="button" className="btn btn-black" onClick={connect}>
              Connect a wallet
            </button>
          )}
          {n.deployed && !n.open ? (
            <p className="small mt-3 text-muted" data-testid="deposit-why">
              {DEPOSITS_CLOSED}
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}

function NoteRow({ n, x, act }: P & { x: Note }) {
  const [ask, setAsk] = useState(false);
  const crowd = n.found?.crowd[x.asset] ?? 0;
  return (
    <div className="rounded-[14px] border border-[#e8e8e8] p-4" data-testid="note" data-asset={x.asset} data-approved={x.approved} data-value={String(x.value)}>
      <div className="flex flex-wrap items-center gap-3">
        <img src={`/tokens/${x.asset}.webp`} alt="" width={24} height={24} className="rounded-full" />
        <span className="text-[18px] tracking-[-0.3px] tabular-nums">{show(x.value, x.asset)}</span>
        <span className="small text-muted">from {age(x)}</span>
        <span className="chip ml-auto" style={x.approved ? undefined : { background: "var(--warn-bg)", color: "var(--warn)" }}>
          {x.approved ? "Ready" : "Waiting for approval"}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="small text-muted">
          One of {crowd} approved {sym(x.asset)} deposit{crowd === 1 ? "" : "s"}
        </p>
        <button type="button" className="small underline underline-offset-2" onClick={() => setAsk(!ask)} aria-expanded={ask} data-testid="exit-toggle">
          Exit right
        </button>
      </div>
      {ask ? (
        <div className="mt-3 border-t border-line pt-3">
          <p className="small text-muted">
            Takes the whole note out in public to <span className="mono">{x.exit}</span>. It needs no approval and no relayer.{" "}
            {x.exitPath ? "That address comes from your key and needs a little ETH for gas first. Sending it ETH from a known wallet ties them together." : "Send it from that wallet."}
          </p>
          <button type="button" className="btn btn-grey btn-sm mt-3" disabled={Boolean(n.phase)} onClick={() => act(() => n.leave(x))} data-testid="exit">
            Take it out
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------- open

const LEVELS = [
  ["Careful", 2.2],
  ["Middle", 1.6],
  ["Close", 1.25],
] as const;

function Open({ n, act, ready, go }: P & { ready: boolean; go: (t: Tab) => void }) {
  const [key, setKey] = useState("nvda");
  const [label, setLabel] = useState("");
  const [typed, setC] = useState<string | null>(null);
  const [b, setB] = useState("");
  const [loanNo, setLoanNo] = useState(-1);
  const [how, setHow] = useHow(n);
  const asset = assetBy(key)!;
  const market = MARKETS.find((m) => m.key === key)!;
  const s = n.states[key];
  const notes = (n.found?.notes ?? []).filter((x) => x.asset === key && x.approved);
  const waiting = (n.found?.notes ?? []).filter((x) => x.asset === key && !x.approved).length;
  const note = pick(notes, label);
  // With no note to spend, one share is filled in as an example, so the health buttons answer right away.
  const c = typed ?? (note ? "" : "1");
  const loan = n.loans.find((l) => l.index === loanNo && l.market === key) ?? null;
  const amount = parseUnits(c, asset.decimals) ?? 0n;
  const add = parseUnits(b, 6) ?? 0n;
  const total = amount + (loan?.collateral ?? 0n);
  const debt = add + (loan?.debt ?? 0n);
  const health = s && debt > 0n ? healthOf(total, debt, s) : null;
  const liq = s ? liquidationPrice(total, debt, s) : null;
  const level = (x: number) => {
    if (!s || total === 0n) return;
    const d = maxDebt(total, BigInt(Math.round(x * 100)) * (WAD / 100n), s) - (loan?.debt ?? 0n);
    setB(units(d > 0n ? (d / 10_000n) * 10_000n : 0n, 6, 2).replace(/,/g, ""));
  };
  const fee = (add * BigInt(PARAMS.borrowFeeBps)) / 10_000n;
  const relay = how.via === "relay" && n.quote ? feeIn(n.quote.fees.open, null) : 0n;
  const out = add - fee - relay;
  const closed = n.deployed && !n.open && (!loan || add > 0n);
  const problem =
    (amount === 0n && !c) || (typed === null && !b)
      ? ""
      : amount === 0n
        ? "Enter the collateral."
        : ready && note && amount > note.value
          ? `This note holds ${show(note.value, key)}.`
          : health !== null && health < (105n * WAD) / 100n
            ? "That is too close to the liquidation line. Borrow less."
            : add > 0n && out <= 0n
              ? "The fees are larger than the loan."
              : add === 0n && !loan
                ? "Enter how much USDG to borrow."
                : "";
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        act(() => n.borrow({ note: note!, amount, borrowAssets: add, loan, market: key, minHealth: health === null ? 0n : (health * 97n) / 100n }, how).then((r) => (setB(""), setC(null), r)));
      }}
    >
      <h2 className="h3">{ready ? "Open a loan" : "Work out a loan"}</h2>
      <div className="pick" role="group" aria-label="Collateral">
        {MARKETS.map((m) => (
          <button key={m.key} type="button" aria-pressed={key === m.key} onClick={() => (setKey(m.key), setLoanNo(-1), setLabel(""))} data-testid={`market-${m.key}`}>
            <img src={`/tokens/${m.key}.webp`} alt="" width={20} height={20} className="rounded-full" /> {sym(m.key)}
          </button>
        ))}
      </div>
      {ready && !notes.length ? (
        <p className="note" data-testid="need-note">
          {waiting ? `Your ${asset.symbol} is waiting for approval.` : `You have no ${asset.symbol} in your private balance.`}{" "}
          <button type="button" className="link" onClick={() => go("balance")}>
            {waiting ? "See your balance" : n.open ? "Deposit first" : "See your private balance"}
          </button>
        </p>
      ) : null}
      {note ? <NotePick id="open-note" notes={notes} value={String(note.label)} set={setLabel} /> : null}
      {n.loans.some((l) => l.market === key && l.collateral > 0n) ? (
        <label className="block">
          <span className="small text-muted">Add to</span>
          <select className="text-input mt-1" value={loanNo} onChange={(e) => setLoanNo(Number(e.target.value))} data-testid="open-loan">
            <option value={-1}>A new loan from a new address</option>
            {n.loans
              .filter((l) => l.market === key && l.collateral > 0n)
              .map((l) => (
                <option key={l.index} value={l.index}>
                  Loan {l.index + 1}, {show(l.collateral, key)}
                </option>
              ))}
          </select>
        </label>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Amount id="collateral" label="Collateral" value={c} set={setC} unit={asset.symbol} max={note ? units(note.value, 18, 18).replace(/,/g, "") : undefined} hint={s ? `1 ${asset.symbol} is ${usd(Number(s.price) / 1e24)}` : "Price not read"} />
        <Amount id="borrow" label={loan ? "Borrow more (can stay empty)" : "Borrow"} value={b} set={setB} unit="USDG" hint={`Limit ${pct(market.lltv)} of the collateral value`} />
      </div>
      <div className="flex flex-wrap gap-2">
        {LEVELS.map(([t, x]) => (
          <button key={t} type="button" className="btn btn-grey btn-sm" disabled={!s || total === 0n} onClick={() => level(x)}>
            {t}, health {x}
          </button>
        ))}
      </div>
      {loan?.outside ? <p className="small text-muted">Somebody added {show(loan.outside, key)} to this loan on Morpho. The figures here leave it out, because only collateral from your private balance counts for borrowing.</p> : null}
      <dl className="kv border-t border-line pt-5" data-testid="preview">
        <dt>Health after</dt>
        <dd>{health === null ? "No debt" : healthText(health)}</dd>
        <dt>Liquidated when {asset.symbol} falls to</dt>
        <dd>{liq === null ? "No debt" : `${usd(liq)}${s ? ` (${pct(liq / (Number(s.price) / 1e24) - 1)})` : ""}`}</dd>
        <dt>NOMIRO fee, {PARAMS.borrowFeeBps / 100}%</dt>
        <dd>{units(fee, 6, 4)} USDG</dd>
        <dt>Relayer</dt>
        <dd>{how.via === "relay" ? (n.quote ? `${units(relay, 6, 3)} USDG` : "Not available") : "None, you pay the gas"}</dd>
        <dt>New private note</dt>
        <dd>{out > 0n ? `${units(out, 6, 2)} USDG` : "None"}</dd>
      </dl>
      {ready ? <How n={n} how={how} set={setHow} step="open" /> : null}
      {problem ? <p className="small text-[#8c1d18]">{problem}</p> : null}
      {ready ? (
        <div>
          <button type="submit" className="btn btn-black" disabled={!note || amount === 0n || Boolean(problem) || closed || !canSend(n, how)} data-testid="open">
            {loan ? (add === 0n ? "Add collateral" : "Borrow more") : "Open the loan"}
          </button>
          {closed ? (
            <p className="small mt-3 text-muted" data-testid="open-why">
              {DEPOSITS_CLOSED}
            </p>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

// ------------------------------------------------------------------ loans

function Loans({ n, act }: P) {
  const open = n.loans.filter((l) => l.collateral > 0n || l.outside > 0n || l.debt > 0n);
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="h3">Your loans</h2>
        {typeof window !== "undefined" && "Notification" in window && Notification.permission === "default" && open.length ? (
          <button type="button" className="btn btn-grey btn-sm" onClick={() => Notification.requestPermission()}>
            Warn me in this browser
          </button>
        ) : null}
      </div>
      {open.map((l) => (
        <LoanCard key={`${l.index}${l.market}`} n={n} act={act} l={l} />
      ))}
      {!open.length ? <p className="body">{n.scanning || (!n.found && n.deployed) ? "Reading your positions." : "No open loan under this key."}</p> : null}
      <p className="small text-muted">Health is read every 30 seconds while this page is open. Nothing watches it when the page is closed.</p>
    </div>
  );
}

function LoanCard({ n, act, l }: P & { l: Loan }) {
  const [mode, setMode] = useState<"repay" | "release">(l.debt === 0n ? "release" : "repay");
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [how, setHow] = useHow(n);
  const now = l.debt === 0n ? "release" : mode;
  const asset = assetBy(l.market)!;
  const notes = (n.found?.notes ?? []).filter((x) => x.asset === "usdg" && x.approved).sort((a, b) => (a.value < b.value ? 1 : -1));
  const note = pick(notes, label);
  const fee = how.via === "relay" && n.quote ? feeIn(n.quote.fees.close, null) : 0n;
  const whole = payoff(l.debt, 0.5) + fee;
  const enough = note ? note.value >= whole : false;
  const part = parseUnits(text, 6) ?? 0n;
  const out = parseUnits(text, 18) ?? 0n;
  const left = healthOf(l.collateral - out, l.debt, l.state);
  const liq = liquidationPrice(l.collateral + l.outside, l.debt, l.state);
  const tight = now === "release" && l.debt > 0n && (out === 0n || out >= l.collateral || (left !== null && left < (110n * WAD) / 100n));
  return (
    <article className="rounded-[14px] border border-[#e8e8e8] p-5" data-testid="loan" data-health={healthText(l.health)} data-debt={String(l.debt)} data-collateral={String(l.collateral)} data-outside={String(l.outside)}>
      <div className="flex flex-wrap items-center gap-3">
        <img src={`/tokens/${l.market}.webp`} alt="" width={24} height={24} className="rounded-full" />
        <h3 className="text-[18px] tracking-[-0.3px]">
          Loan {l.index + 1}, {asset.symbol}
        </h3>
        <span className="chip ml-auto" style={l.health !== null && l.health < (115n * WAD) / 100n ? { background: "#fdeceb", color: "#8c1d18" } : undefined}>
          {l.health === null ? "No debt" : `Health ${healthText(l.health)}`}
        </span>
      </div>
      <dl className="kv mt-4">
        <dt>One-time address</dt>
        <dd>
          <a className="link mono" href={explorerAddress(l.oneTime)} target="_blank" rel="noreferrer">
            {shortAddress(l.oneTime)}
          </a>
        </dd>
        <dt>Collateral</dt>
        <dd>{show(l.collateral, l.market)}</dd>
        {l.outside > 0n ? (
          <>
            <dt>Added by somebody else</dt>
            <dd>{show(l.outside, l.market)}</dd>
          </>
        ) : null}
        <dt>Debt</dt>
        <dd>{show(l.debt, "usdg")}</dd>
        <dt>Liquidated when {asset.symbol} falls to</dt>
        <dd>{liq === null ? "No debt" : usd(liq)}</dd>
        {l.authorized ? (
          <>
            <dt>Morpho permission</dt>
            <dd>On, until a step without the stronger setting</dd>
          </>
        ) : null}
      </dl>
      {l.outside > 0n ? (
        <p className="note mt-4">
          What somebody else added belongs to this loan&apos;s address, but it cannot become a private note. <Link className="link" href="/method#outside">How to take it out</Link>
        </p>
      ) : null}
      {l.collateral > 0n || l.debt > 0n ? (
      <form
        className="mt-5 grid gap-5 border-t border-line pt-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (now === "repay") act(() => n.repay({ note: note!, loan: l, amount: text ? part : "all", collateral: !text }, how).then((r) => (setText(""), r)));
          else act(() => n.release({ loan: l, amount: l.debt === 0n && !text ? "all" : out, minHealth: left === null ? 0n : (left * 97n) / 100n }, how).then((r) => (setText(""), r)));
        }}
      >
        {l.debt > 0n ? (
          <div className="seg w-fit" role="group" aria-label="What to do">
            {(["repay", "release"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={now === m} onClick={() => (setMode(m), setText(""))} data-testid={`mode-${m}`} style={{ fontSize: 13, lineHeight: "20px", padding: "5px 12px" }}>
                {m === "repay" ? "Repay" : "Take collateral out"}
              </button>
            ))}
          </div>
        ) : null}
        {now === "repay" ? (
          note ? (
            <>
              <NotePick id="repay-note" notes={notes} value={String(note.label)} set={setLabel} />
              <Amount id="repay-amount" label="Repay (empty repays everything)" value={text} set={setText} unit="USDG" />
              <p className="small text-muted">
                {text
                  ? "Repays a part. The collateral stays."
                  : enough
                    ? "Repays the whole debt and returns all collateral to your private balance. What is left over comes back as notes."
                    : `One note must hold at least ${show(whole, "usdg")} to repay everything. Repay a part with this note, or deposit more USDG.`}
              </p>
            </>
          ) : (
            <p className="note">You need USDG in your private balance to repay. The loan paid out slightly less than you owe, because of the fee and interest, so some extra USDG is always needed at the end.</p>
          )
        ) : (
          <Amount id="release-amount" label={l.debt === 0n ? "Take out (empty takes everything)" : "Take out"} value={text} set={setText} unit={asset.symbol} hint={l.debt > 0n && out > 0n ? `Health after: ${healthText(left)}. It must stay at 1.10 or more.` : undefined} />
        )}
        <How n={n} how={how} set={setHow} step={now === "repay" ? "close" : "release"} />
        <div>
          <button
            type="submit"
            className="btn btn-black btn-sm"
            data-testid="loan-go"
            disabled={!canSend(n, how) || (now === "repay" ? !note || (text ? part === 0n || part >= l.debt || part + fee > note.value : !enough) : l.debt > 0n ? tight : text ? out === 0n || out > l.collateral : false)}
          >
            {now === "repay" ? (text ? "Repay a part" : "Repay and close") : "Take collateral out"}
          </button>
        </div>
      </form>
      ) : null}
    </article>
  );
}

// --------------------------------------------------------------- cash out

function CashOut({ n, act }: P) {
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [how, setHow] = useHow(n);
  const notes = (n.found?.notes ?? []).filter((x) => x.approved);
  const note = pick(notes, label);
  if (!note) return <p className="body">{n.found ? "You have no approved note to cash out." : "Reading your balance."}</p>;
  const asset = assetBy(note.asset)!;
  const amount = parseUnits(text, asset.decimals) ?? 0n;
  const used = n.events?.notes.some((x) => x[1].toLowerCase() === to.toLowerCase()) ?? false;
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        act(() => n.cashOut({ note, amount, recipient: to as Hex }, how).then((r) => (setText(""), r)));
      }}
    >
      <div>
        <h2 className="h3">Cash out</h2>
        <p className="body mt-3 max-w-[560px]">Sends a note, or a part of it, to any address. The amount, the time and the receiving address are public.</p>
      </div>
      <NotePick id="cash-note" notes={notes} value={String(note.label)} set={setLabel} />
      <Amount id="cash-amount" label="Amount" value={text} set={setText} unit={asset.symbol} max={units(note.value, asset.decimals, asset.decimals).replace(/,/g, "")} />
      <label className="block">
        <span className="small text-muted">To address</span>
        <input className="text-input mono mt-1" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x" spellCheck={false} autoComplete="off" data-testid="cash-to" />
      </label>
      {used ? <p className="note note-bad">This address already appears in a pool deposit. Sending here shows the two belong together.</p> : null}
      <How n={n} how={how} set={setHow} step="cashOut" keep={false} />
      <div>
        <button type="submit" className="btn btn-black" disabled={!canSend(n, how) || !isAddress(to) || amount === 0n || amount > note.value} data-testid="cash">
          Send
        </button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------- side

function Side({ n }: { n: Nomiro }) {
  const crowd = n.found?.crowd;
  const count = (k: string) => (crowd ? (crowd[k] ?? 0) : null);
  return (
    <aside className="grid gap-4">
      <div className="box">
        <h2 className="h3">How many you hide among</h2>
        <p className="small mt-3 text-muted">{n.deployed ? "Approved deposits per pool. A small number means little privacy." : "The pools are not deployed, so the number is zero everywhere."}</p>
        <dl className="kv mt-5">
          {ASSETS.map((a) => (
            <div key={a.key} className="contents">
              <dt>{a.symbol}</dt>
              <dd>{n.deployed ? (count(a.key) ?? "Open your key to read") : 0}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="box">
        <h2 className="h3">Before you use it</h2>
        <ul className="small mt-4 grid gap-3 text-sub">
          <li>The loan, its size and its liquidation price are public, under the one-time address.</li>
          <li>Anyone can liquidate it when the price falls far enough.</li>
          <li>The issuer of a stock token can pause it, block an address or burn a balance. That would also hit the pool.</li>
          <li>Losing the key or the passphrase means losing the collateral.</li>
        </ul>
        <Link href="/method#losses" className="more mt-5 text-[14px]">
          All ways to lose funds
        </Link>
      </div>
      <p className="small px-2 text-muted">{USDG.symbol} and stock tokens only. Proof files are loaded from this site and checked before use.</p>
    </aside>
  );
}
