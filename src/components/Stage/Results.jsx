import { useState } from 'react';
import CountUp from '../CountUp.jsx';
import TokenRow from './TokenRow.jsx';
import Heatmap from './Heatmap.jsx';
import Counterparties from './Counterparties.jsx';
import { fmtUsd, fmtEth, fmtDate, shortHash } from '../../lib/format.js';

export default function Results({
  address, cfg, normalEth, internalEth, tokenData, ethUsd,
  normalTxns, internalTxns, tokenTxns, tokenPrices,
}) {
  const [copied, setCopied] = useState(false);

  // Combine normal + internal ETH
  const ethInEth  = normalEth.inEth  + internalEth.inEth;
  const ethOutEth = normalEth.outEth + internalEth.outEth;
  const ethInUsd  = ethUsd ? ethInEth  * ethUsd : 0;
  const ethOutUsd = ethUsd ? ethOutEth * ethUsd : 0;

  // Grand totals
  const totalInUsd  = ethInUsd  + tokenData.totalInUsd;
  const totalOutUsd = ethOutUsd + tokenData.totalOutUsd;
  const totalVolUsd = totalInUsd + totalOutUsd;

  // Timeline — use whichever source has the earliest tx
  const allFirstTxs = [normalEth.firstTx, internalEth.firstTx].filter(Boolean);
  const allLastTxs  = [normalEth.lastTx,  internalEth.lastTx ].filter(Boolean);
  const firstTx = [...allFirstTxs].sort((a, b) => parseInt(a.timeStamp) - parseInt(b.timeStamp))[0];
  const lastTx  = [...allLastTxs].sort((a, b) => parseInt(b.timeStamp) - parseInt(a.timeStamp))[0];
  const activeDays = firstTx && lastTx
    ? Math.max(1, Math.ceil((parseInt(lastTx.timeStamp) - parseInt(firstTx.timeStamp)) / 86400))
    : 0;

  const totalTxns = normalEth.count + internalEth.count + tokenData.txCount;

  function copyAddr() {
    navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }

  return (
    <div className="results">

      {/* Wallet bar */}
      <div className="wbar">
        <div className="wbar-left">
          <span className="chain-pill eth">{cfg.name}</span>
          <span className="wbar-addr">{address}</span>
        </div>
        <div className="wbar-actions">
          <button className={`ghost-btn${copied ? ' ok' : ''}`} onClick={copyAddr}>
            {copied ? 'Copied ✓' : 'Copy'}
          </button>
          <a className="ghost-btn" href={`${cfg.explorer}/address/${address}`} target="_blank" rel="noreferrer">
            Explorer ↗
          </a>
        </div>
      </div>

      {/* Row 1: USD headline numbers */}
      <div className="metrics">
        <div className="mcard c-green">
          <div className="mcard-label">Total Volume</div>
          <div className="mcard-primary"><CountUp target={totalVolUsd} formatter={fmtUsd} duration={1100} /></div>
          <div className="mcard-secondary">ETH + internal + tokens</div>
        </div>
        <div className="mcard c-gold">
          <div className="mcard-label">Total Received</div>
          <div className="mcard-primary"><CountUp target={totalInUsd} formatter={fmtUsd} duration={900} /></div>
          <div className="mcard-secondary">all inbound USD</div>
        </div>
        <div className="mcard c-red">
          <div className="mcard-label">Total Sent</div>
          <div className="mcard-primary"><CountUp target={totalOutUsd} formatter={fmtUsd} duration={900} /></div>
          <div className="mcard-secondary">all outbound USD</div>
        </div>
      </div>

      {/* Row 2: supporting stats */}
      <div className="metrics-row2">
        <div className="mcard c-blue">
          <div className="mcard-label">Transactions</div>
          <div className="mcard-primary">{totalTxns.toLocaleString()}</div>
          <div className="mcard-secondary">{normalEth.count} normal · {internalEth.count} internal · {tokenData.txCount} token</div>
        </div>
        <div className="mcard c-violet">
          <div className="mcard-label">ETH Volume</div>
          <div className="mcard-primary"><CountUp target={ethInEth + ethOutEth} formatter={fmtEth} duration={800} /></div>
          <div className="mcard-secondary">{ethUsd ? fmtUsd(ethInUsd + ethOutUsd) + ' USD' : 'normal + internal'}</div>
        </div>
        <div className="mcard c-fog">
          <div className="mcard-label">Active</div>
          <div className="mcard-primary">{activeDays ? activeDays.toLocaleString() + 'd' : '—'}</div>
          <div className="mcard-secondary">{fmtDate(firstTx?.timeStamp).slice(0, 10)} → now</div>
        </div>
      </div>

      {/* Activity over time */}
      <Heatmap normalTxns={normalTxns} internalTxns={internalTxns} tokenTxns={tokenTxns} />

      {/* Who this wallet actually deals with */}
      <Counterparties
        normalTxns={normalTxns}
        internalTxns={internalTxns}
        tokenTxns={tokenTxns}
        address={address}
        ethUsd={ethUsd}
        tokenPrices={tokenPrices}
        explorer={cfg.explorer}
      />

      {/* ETH breakdown */}
      <div className="dtable" style={{ marginTop: 12 }}>
        <div className="dtable-head">ETH Flow</div>
        <div className="drow">
          <span className="dkey">Normal — received</span>
          <span className="dval">
            {fmtEth(normalEth.inEth)}
            {ethUsd ? <> · <span style={{ color: 'var(--accent)' }}>{fmtUsd(normalEth.inEth * ethUsd)}</span></> : null}
          </span>
        </div>
        <div className="drow">
          <span className="dkey">Normal — sent</span>
          <span className="dval">
            {fmtEth(normalEth.outEth)}
            {ethUsd ? <> · <span style={{ color: 'var(--red)' }}>{fmtUsd(normalEth.outEth * ethUsd)}</span></> : null}
          </span>
        </div>
        <div className="drow">
          <span className="dkey">Internal — received</span>
          <span className="dval">
            {fmtEth(internalEth.inEth)}
            {ethUsd ? <> · <span style={{ color: 'var(--accent)' }}>{fmtUsd(internalEth.inEth * ethUsd)}</span></> : null}
          </span>
        </div>
        <div className="drow">
          <span className="dkey">Internal — sent</span>
          <span className="dval">
            {fmtEth(internalEth.outEth)}
            {ethUsd ? <> · <span style={{ color: 'var(--red)' }}>{fmtUsd(internalEth.outEth * ethUsd)}</span></> : null}
          </span>
        </div>
        <div className="drow">
          <span className="dkey">First TX</span>
          <span className="dval">
            {fmtDate(firstTx?.timeStamp)}
            {firstTx?.hash ? (
              <> · <a className="tx-link" href={`${cfg.explorer}/tx/${firstTx.hash}`} target="_blank" rel="noreferrer">{shortHash(firstTx.hash)} ↗</a></>
            ) : null}
          </span>
        </div>
        <div className="drow">
          <span className="dkey">Latest TX</span>
          <span className="dval">{fmtDate(lastTx?.timeStamp)}</span>
        </div>
        {ethUsd ? (
          <div className="drow">
            <span className="dkey">ETH price used</span>
            <span className="dval">${ethUsd.toLocaleString('en', { maximumFractionDigits: 2 })}</span>
          </div>
        ) : null}
      </div>

      {/* All token flows */}
      {tokenData.tokenList.length > 0 ? (
        <div className="dtable" style={{ marginTop: 12 }}>
          <div className="dtable-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Token Flows — all {tokenData.tokenList.length} token{tokenData.tokenList.length !== 1 ? 's' : ''}</span>
            {tokenData.unpricedCount > 0 ? (
              <span style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 400 }}>
                {tokenData.unpricedCount} unpriced (raw amounts shown)
              </span>
            ) : null}
          </div>
          {tokenData.tokenList.map((t, i) => (
            <TokenRow key={t.contract} token={t} index={i} />
          ))}
        </div>
      ) : (
        <div className="dtable" style={{ marginTop: 12 }}>
          <div className="dtable-head">Token Flows</div>
          <div className="drow"><span className="dkey" style={{ color: 'var(--text-3)' }}>No ERC-20 token transfers found</span></div>
        </div>
      )}

    </div>
  );
}
