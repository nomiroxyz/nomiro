"use client";

import { useMemo, useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "@/components/wallet/WalletProvider";
import { useWalletModal } from "@/components/wallet/WalletButton";
import { useLocalStore } from "@/components/wallet/useLocalStore";
import { explorerAddress, isAddress } from "@/config/brand";
import { storageKey } from "@/config/storage";
import { explain, rpcCall, waitForReceipt } from "@/lib/client";
import creation from "@/lib/contracts/creation.json";
import { deployment, plan, type Who } from "@/lib/contracts/plan";

type Saved = { who: Who; block: number; txs: string[] };

/** Sends the plan one transaction at a time. Progress is kept in this browser, so a reload continues where it stopped. */
export function DeployPanel() {
  const w = useWallet();
  const modal = useWalletModal();
  const [f, setF] = useState({ owner: "", treasury: "", publisher: "" });
  const [saved, setSaved] = useLocalStore<Saved | null>(storageKey("deploy"), null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const steps = useMemo(() => (saved ? plan(creation, saved.who) : []), [saved]);
  const done = saved?.txs.length ?? 0;
  const full = isAddress(f.owner) && isAddress(f.treasury) && isAddress(f.publisher);

  const prepare = async () => {
    if (!w.address) return modal.open();
    try {
      const nonce = Number(BigInt(await rpcCall<string>("eth_getTransactionCount", [w.address, "latest"])));
      const block = Number(BigInt(await rpcCall<string>("eth_blockNumber", [])));
      setSaved({ who: { deployer: w.address as Hex, nonce, owner: f.owner as Hex, treasury: f.treasury as Hex, publisher: f.publisher as Hex }, block, txs: [] });
      setMsg("");
    } catch (e) {
      setMsg(explain(e));
    }
  };
  const next = async () => {
    if (!saved || !w.address) return modal.open();
    const s = steps[done];
    setBusy(true);
    try {
      if (w.address.toLowerCase() !== saved.who.deployer.toLowerCase()) throw new Error(`Connect ${saved.who.deployer}.`);
      const nonce = Number(BigInt(await rpcCall<string>("eth_getTransactionCount", [w.address, "latest"])));
      if (nonce !== saved.who.nonce + done) throw new Error(`The wallet's transaction count is ${nonce}, expected ${saved.who.nonce + done}. Start over: the computed addresses are no longer right.`);
      setMsg(`Confirm ${s.name} in the wallet`);
      const hash = await w.sendTransaction({ data: s.data });
      setMsg(`Waiting for ${hash}`);
      const r = await waitForReceipt(hash, 300_000);
      if (!r.ok || r.contractAddress?.toLowerCase() !== s.address.toLowerCase()) throw new Error(`${s.name} failed on chain. Start over.`);
      setSaved({ ...saved, txs: [...saved.txs, hash] });
      setMsg(`${s.name} deployed`);
    } catch (e) {
      setMsg(explain(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="box mt-14 grid gap-6">
      {!saved ? (
        <>
          {(
            [
              ["owner", "Owner: proposes changes, 6 hour wait (best a multisig)"],
              ["treasury", "Treasury: receives half of the borrow fee, fixed"],
              ["publisher", "Publisher: approves deposits"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="block">
              <span className="small text-muted">{label}</span>
              <input className="text-input mono mt-1" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.trim() })} placeholder="0x" spellCheck={false} data-testid={`deploy-${k}`} />
            </label>
          ))}
          <div>
            <button type="button" className="btn btn-black btn-sm" onClick={prepare} disabled={Boolean(w.address) && !full} data-testid="deploy-prepare">
              {w.address ? "Compute the addresses" : "Connect a wallet"}
            </button>
          </div>
        </>
      ) : (
        <>
          <table className="tbl stack">
            <thead>
              <tr>
                <th>Contract</th>
                <th>Address</th>
                <th>Creation code sha256</th>
                <th className="r">State</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((s, i) => (
                <tr key={s.name}>
                  <td data-l="Contract">{s.name}</td>
                  <td data-l="Address" className="mono">
                    <a className="link" href={explorerAddress(s.address)} target="_blank" rel="noreferrer">
                      {s.address}
                    </a>
                  </td>
                  <td data-l="Creation code sha256" className="mono">
                    {(creation as Record<string, { sha256: string }>)[s.contract].sha256}
                  </td>
                  <td data-l="State" className="r">
                    {i < done ? "Deployed" : i === done ? "Next" : "Waiting"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap gap-2">
            {done < steps.length ? (
              <button type="button" className="btn btn-black btn-sm" onClick={next} disabled={busy} data-testid="deploy-next">
                Deploy {steps[done].name} ({done + 1} of {steps.length})
              </button>
            ) : null}
            <button type="button" className="btn btn-grey btn-sm" disabled={busy} onClick={() => setSaved(null)}>
              Start over
            </button>
          </div>
          {done === steps.length ? (
            <div>
              <p className="small">Paste this as DEPLOYED in src/config/contracts.ts:</p>
              <pre className="note mono mt-2 whitespace-pre-wrap" data-testid="deploy-json">
                {JSON.stringify(deployment(steps, saved.block, saved.txs), null, 2)}
              </pre>
            </div>
          ) : null}
        </>
      )}
      <p className="small" aria-live="polite" data-testid="deploy-status">
        {msg}
      </p>
    </div>
  );
}
