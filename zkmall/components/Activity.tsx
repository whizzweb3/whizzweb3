"use client";
import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { explorerUrl, isLocalChain } from "@/lib/chains";

type Item = { txHash: string; blockNumber: string; timestamp: number; confirmations: string; signer: string; recipient: string; symbol: string; decimals: number; amount: string };
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function Activity() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const r = await fetch("/api/activity");
        const j = await r.json();
        if (!live) return;
        setErr(!r.ok);
        setItems(j.items ?? []);
      } catch { if (live) setErr(true); }
    };
    load();
    const t = setInterval(load, 5000);
    return () => { live = false; clearInterval(t); };
  }, []);

  return (
    <div>
      <div className="panel-head">
        <h1>Activity</h1>
        {isLocalChain && <span className="chip chip-warn">Local test network</span>}
      </div>
      <p className="muted">Settlements read directly from the contract&apos;s <span className="mono">IntentSettled</span> events.</p>
      {err && <p className="err">Couldn&apos;t reach the chain. Is the local node running?</p>}
      {items === null ? <p className="muted">Loading…</p> : items.length === 0 ? (
        <div className="empty"><h3>No settlements yet</h3><p className="muted">Relayed transfers will appear here once they confirm on-chain.</p></div>
      ) : (
        <ul className="activity" data-testid="activity-list">
          {items.map((i) => (
            <li key={i.txHash}>
              <div className="a-main">
                <strong>{Number(formatUnits(BigInt(i.amount), i.decimals)).toLocaleString(undefined, { maximumFractionDigits: 4 })} {i.symbol}</strong>
                <span className="muted">{short(i.signer)} → {short(i.recipient)}</span>
              </div>
              <div className="a-meta">
                {explorerUrl ? <a className="mono link" href={`${explorerUrl}/tx/${i.txHash}`} target="_blank" rel="noreferrer">{short(i.txHash)}</a> : <span className="mono" title={i.txHash}>{short(i.txHash)}</span>}
                <span className="chip chip-ok">Confirmed · {i.confirmations} conf.</span>
                <span className="muted">{new Date(i.timestamp * 1000).toLocaleString()}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
