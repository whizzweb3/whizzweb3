"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { erc20Abi, formatUnits, getAddress, isAddress, parseUnits, type Address, type Hex } from "viem";
import { useAccount, useConnect, useDisconnect, useReadContracts, useSignTypedData, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { encryptForRelay, envelopeAad } from "@/lib/crypto";
import { intentDomain, intentTypes, serializeIntent, settlementAbi, type PublicRelayConfig, type TransferIntent } from "@/lib/intent";
import { explorerUrl } from "@/lib/chains";

type Stage = "idle" | "signing" | "encrypting" | "relaying" | "confirmed" | "error";
type RelayOk = { status: "confirmed" | "submitted"; txHash: Hex; blockNumber?: string; gasUsed?: string; relayer: Address; duplicate: boolean };

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const fmt = (v: bigint, d: number) => Number(formatUnits(v, d)).toLocaleString(undefined, { maximumFractionDigits: 4 });

function useRelayConfig() {
  return useQuery<PublicRelayConfig>({
    queryKey: ["relay-config"],
    queryFn: async () => {
      const r = await fetch("/api/relay/config");
      const j = await r.json();
      if (!r.ok) throw new Error(j.message ?? "Relay unavailable");
      return j;
    },
    retry: 1,
  });
}

export function SendFlow() {
  const cfgQ = useRelayConfig();
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connect, isPending: connecting, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();

  const cfg = cfgQ.data;
  const [tokenAddr, setTokenAddr] = useState<Address | "">("");
  const token = cfg?.tokens.find((t) => t.address === tokenAddr) ?? cfg?.tokens[0];
  const [recipient, setRecipient] = useState("");
  const [amountStr, setAmountStr] = useState("");
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RelayOk | null>(null);
  const [reviewing, setReviewing] = useState(false);

  const wrongNetwork = isConnected && cfg && chainId !== cfg.chainId;

  const reads = useReadContracts({
    allowFailure: false,
    query: { enabled: !!(cfg && token && address && !wrongNetwork), refetchInterval: 4000 },
    contracts: cfg && token && address ? [
      { address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address] },
      { address: token.address, abi: erc20Abi, functionName: "allowance", args: [address, cfg.settlement] },
      { address: cfg.settlement, abi: settlementAbi, functionName: "nonces", args: [address] },
    ] : [],
  });
  const [balance, allowance, nonce] = (reads.data ?? []) as [bigint?, bigint?, bigint?];

  const amount = useMemo(() => {
    if (!token || !/^\d*\.?\d*$/.test(amountStr) || amountStr === "" || amountStr === ".") return null;
    try { return parseUnits(amountStr, token.decimals); } catch { return null; }
  }, [amountStr, token]);

  const recipientValid = isAddress(recipient);
  const validation = (() => {
    if (!recipient) return null;
    if (!recipientValid) return "Enter a valid 0x address.";
    if (address && getAddress(recipient) === getAddress(address)) return "You can't send to yourself.";
    if (cfg && getAddress(recipient) === cfg.settlement) return "That's the settlement contract, not a recipient.";
    if (amountStr && amount === null) return "Enter a valid amount.";
    if (amount === 0n) return "Amount must be greater than zero.";
    if (amount && balance !== undefined && amount > balance) return "Amount exceeds your balance.";
    return null;
  })();
  const formReady = !!(recipientValid && amount && amount > 0n && !validation && balance !== undefined);
  const needsApproval = formReady && allowance !== undefined && amount! > allowance;

  const { writeContract, data: approveHash, isPending: approving, error: approveError, reset: resetApprove } = useWriteContract();
  const approveRcpt = useWaitForTransactionReceipt({ hash: approveHash });
  useEffect(() => { if (approveRcpt.isSuccess) reads.refetch(); }, [approveRcpt.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps

  const { signTypedDataAsync } = useSignTypedData();

  async function submit() {
    if (!cfg || !token || !address || !amount || nonce === undefined) return;
    setError(null);
    setResult(null);
    try {
      setStage("signing");
      const intent: TransferIntent = {
        signer: address, token: token.address, recipient: getAddress(recipient), amount, nonce,
        deadline: BigInt(Math.floor(Date.now() / 1000) + Math.min(600, cfg.maxDeadlineSeconds)),
      };
      const signature = await signTypedDataAsync({ domain: intentDomain(cfg.chainId, cfg.settlement), types: intentTypes, primaryType: "TransferIntent", message: intent });
      setStage("encrypting");
      const envelope = await encryptForRelay(JSON.stringify({ intent: serializeIntent(intent), signature }), cfg.encryptionPublicKey, envelopeAad(cfg.chainId, cfg.settlement));
      setStage("relaying");
      const r = await fetch("/api/relay/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(envelope) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message ?? "Relay rejected the request");
      let res = j as RelayOk;
      while (res.status === "submitted") {
        await new Promise((ok) => setTimeout(ok, 2000));
        const s = await (await fetch(`/api/relay/status?hash=${res.txHash}`)).json();
        if (s.status === "failed") throw new Error("Transaction failed on-chain.");
        if (s.status === "confirmed") res = { ...res, status: "confirmed", blockNumber: s.blockNumber };
      }
      setResult(res);
      setStage("confirmed");
      reads.refetch();
    } catch (e: any) {
      const msg = e?.shortMessage ?? e?.message ?? "Something went wrong.";
      setError(/reject|denied/i.test(msg) ? "Signature request was declined in your wallet." : msg);
      setStage("error");
    }
  }

  function reset() {
    setStage("idle"); setResult(null); setError(null); setReviewing(false); setAmountStr(""); setRecipient(""); resetApprove();
  }

  if (cfgQ.isLoading) return <div className="panel"><p className="muted">Connecting to relay…</p></div>;
  if (cfgQ.isError || !cfg) return (
    <div className="panel"><h2>Relay unavailable</h2><p className="muted">{(cfgQ.error as Error)?.message} Start the local chain and relay, then refresh.</p></div>
  );

  const busy = stage === "signing" || stage === "encrypting" || stage === "relaying";

  return (
    <div className="send">
      <div className="panel">
        <div className="panel-head">
          <h1>Send</h1>
          <span className={`chip ${cfg.isLocal ? "chip-warn" : ""}`} title="Network the relay settles on">{cfg.chainName}</span>
        </div>

        {!isConnected ? (
          <div className="connect">
            <p className="muted">Connect a wallet to start. ZKmall never asks for your seed phrase or private key.</p>
            <div className="connect-list">
              {connectors.map((c) => (
                <button key={c.uid} className="btn btn-outline" disabled={connecting} onClick={() => connect({ connector: c, chainId: cfg.chainId })} data-testid={`connect-${c.id}`}>
                  {c.id === "injected" ? "Browser wallet" : c.name}
                </button>
              ))}
            </div>
            {connectors.some((c) => c.id.startsWith("anvil")) && <p className="note">Anvil test wallets are local-only development accounts whose keys are held by the local Anvil node.</p>}
            {connectError && <p className="err">{connectError.message.split("\n")[0]}</p>}
          </div>
        ) : wrongNetwork ? (
          <div className="connect">
            <p>Your wallet is on a different network. Switch to <strong>{cfg.chainName}</strong> to continue.</p>
            <button className="btn btn-primary" disabled={switching} onClick={() => switchChain({ chainId: cfg.chainId })}>Switch network</button>
          </div>
        ) : stage === "confirmed" && result ? (
          <div className="done" data-testid="confirmed">
            <div className="done-mark" aria-hidden="true" />
            <h2>Transfer settled</h2>
            <p className="muted">{amountStr} {token?.symbol} sent to {short(recipient)}. The relayer paid the gas.</p>
            <dl className="kv">
              <div><dt>Transaction</dt><dd className="mono" data-testid="tx-hash">{result.txHash}</dd></div>
              {result.blockNumber && <div><dt>Block</dt><dd>{result.blockNumber}</dd></div>}
              {result.gasUsed && <div><dt>Gas paid by relayer</dt><dd>{Number(result.gasUsed).toLocaleString()} units</dd></div>}
              <div><dt>Relayer</dt><dd className="mono">{short(result.relayer)}</dd></div>
            </dl>
            {explorerUrl ? <a className="link" href={`${explorerUrl}/tx/${result.txHash}`} target="_blank" rel="noreferrer">View on explorer ↗</a>
              : <p className="note">Local test network — no public explorer. Settled transfers appear on the Activity page.</p>}
            <button className="btn btn-primary" onClick={reset}>Send another</button>
          </div>
        ) : (
          <>
            <div className="acct">
              <span className="mono">{short(address!)}</span>
              <button className="link" onClick={() => disconnect()}>Disconnect</button>
            </div>

            <label className="field">
              <span>Asset</span>
              <select value={token?.address} onChange={(e) => setTokenAddr(e.target.value as Address)} disabled={busy || reviewing}>
                {cfg.tokens.map((t) => <option key={t.address} value={t.address}>{t.symbol}</option>)}
              </select>
              <small className="muted" data-testid="balance">Balance: {balance === undefined ? "…" : `${fmt(balance, token!.decimals)} ${token!.symbol}`}</small>
            </label>

            <label className="field">
              <span>Recipient</span>
              <input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} placeholder="0x…" spellCheck={false} autoComplete="off" disabled={busy || reviewing} data-testid="recipient" />
            </label>

            <label className="field">
              <span>Amount</span>
              <div className="amount">
                <input value={amountStr} onChange={(e) => setAmountStr(e.target.value.replace(",", "."))} placeholder="0.00" inputMode="decimal" disabled={busy || reviewing} data-testid="amount" />
                {balance !== undefined && <button className="link" onClick={() => setAmountStr(formatUnits(balance, token!.decimals))} disabled={busy || reviewing}>Max</button>}
              </div>
            </label>

            {validation && <p className="err">{validation}</p>}

            {needsApproval && !approveRcpt.isSuccess ? (
              <div className="approve">
                <h3>One-time approval</h3>
                <p className="muted">Allow the ZKmall settlement contract to move {token!.symbol} for transfers you sign. This is a normal transaction, so <strong>your wallet pays its gas</strong>. Transfers after that are gas-free for you.</p>
                <button className="btn btn-primary" data-testid="approve" disabled={approving || approveRcpt.isLoading}
                  onClick={() => writeContract({ address: token!.address, abi: erc20Abi, functionName: "approve", args: [cfg.settlement, amount!] })}>
                  {approving ? "Confirm in wallet…" : approveRcpt.isLoading ? "Approving…" : `Approve ${amountStr} ${token!.symbol}`}
                </button>
                {approveError && <p className="err">{(approveError as any).shortMessage ?? approveError.message}</p>}
              </div>
            ) : !reviewing ? (
              <button className="btn btn-primary btn-block" disabled={!formReady || needsApproval} onClick={() => setReviewing(true)} data-testid="review">Review transfer</button>
            ) : (
              <div className="review" data-testid="review-panel">
                <dl className="kv">
                  <div><dt>You send</dt><dd>{amountStr} {token!.symbol}</dd></div>
                  <div><dt>To</dt><dd className="mono">{short(recipient)}</dd></div>
                  <div><dt>Network fee</dt><dd>Paid by ZKmall relayer</dd></div>
                  <div><dt>Valid for</dt><dd>10 minutes, single use</dd></div>
                </dl>
                <Stages stage={stage} />
                {error && <p className="err" data-testid="error">{error}</p>}
                <div className="row">
                  <button className="btn btn-ghost" onClick={() => { setReviewing(false); setStage("idle"); setError(null); }} disabled={busy}>Edit</button>
                  <button className="btn btn-primary grow" onClick={submit} disabled={busy} data-testid="sign">
                    {stage === "signing" ? "Sign in wallet…" : stage === "encrypting" ? "Encrypting…" : stage === "relaying" ? "Settling…" : stage === "error" ? "Try again" : "Sign & send"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <aside className="aside">
        <h3>What happens when you sign</h3>
        <ol>
          <li>Your wallet signs an intent bound to this exact transfer, chain and contract.</li>
          <li>Your browser encrypts it to the relay&apos;s key before it leaves your device.</li>
          <li>The relay decrypts, checks and simulates it, then submits it and pays the gas.</li>
        </ol>
        <p className="note">
          <strong>Private in transit.</strong> Your request is encrypted on your device and can only be opened by the ZKmall relay, which must process it to settle your transfer.
          <br />
          <strong>Public once settled.</strong> The sender, recipient, token and amount are visible on-chain, like any other Elysium transfer.
        </p>
      </aside>
    </div>
  );
}

function Stages({ stage }: { stage: Stage }) {
  const order: Stage[] = ["signing", "encrypting", "relaying", "confirmed"];
  const labels = ["Sign", "Encrypt", "Relay", "Settle"];
  const idx = order.indexOf(stage);
  return (
    <ol className="stages" aria-label="Progress">
      {labels.map((l, i) => (
        <li key={l} className={idx > i ? "done" : idx === i ? "active" : ""}>{l}</li>
      ))}
    </ol>
  );
}
