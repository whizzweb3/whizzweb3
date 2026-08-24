import { buildCounterparties } from '../../lib/counterparties.js';
import { fmtUsd, shortHash } from '../../lib/format.js';

export default function Counterparties({ normalTxns, internalTxns, tokenTxns, address, ethUsd, tokenPrices, explorer }) {
  const all = buildCounterparties(normalTxns, internalTxns, tokenTxns, address, ethUsd, tokenPrices);
  const top = all.slice(0, 8);
  const remaining = all.length - top.length;

  return (
    <div className="dtable" style={{ marginTop: 12 }}>
      <div className="dtable-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Top Counterparties</span>
        <span style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 400 }}>{all.length} unique addresses</span>
      </div>

      {top.length === 0 ? (
        <div className="drow"><span className="dkey" style={{ color: 'var(--text-3)' }}>No counterparties found</span></div>
      ) : top.map((c, i) => (
        <div className="drow" key={c.address} style={i % 2 !== 0 ? { background: 'rgba(255,255,255,0.015)' } : undefined}>
          <span className="dkey" style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <a href={`${explorer}/address/${c.address}`} target="_blank" rel="noreferrer" className="tx-link" style={{ fontSize: 11 }}>
              {shortHash(c.address)}
            </a>
            {c.label && (
              <span style={{ fontSize: 9, background: 'rgba(96,165,250,0.12)', color: 'var(--blue)', padding: '2px 6px', borderRadius: 2, whiteSpace: 'nowrap' }}>
                {c.label}
              </span>
            )}
          </span>
          <span className="dval" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
            {c.hasUsd ? (
              <span style={{ fontSize: 12 }}>
                <span style={{ color: 'var(--accent)' }}>{fmtUsd(c.inUsd)}</span>
                <span style={{ color: 'var(--text-3)', margin: '0 4px' }}>in</span>
                <span style={{ color: 'var(--red)' }}>{fmtUsd(c.outUsd)}</span>
                <span style={{ color: 'var(--text-3)', margin: '0 4px' }}>out</span>
              </span>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--text-3)' }}>no price data</span>
            )}
            <span style={{ fontSize: 10, color: 'var(--text-3)' }}>{c.txCount} txns</span>
          </span>
        </div>
      ))}

      {remaining > 0 && (
        <div className="drow">
          <span className="dkey" style={{ color: 'var(--text-3)' }}>
            + {remaining} more counterpart{remaining !== 1 ? 'ies' : 'y'}
          </span>
        </div>
      )}
    </div>
  );
}
