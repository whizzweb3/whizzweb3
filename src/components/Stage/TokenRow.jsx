import { fmtUsd, fmtAmt } from '../../lib/format.js';

export default function TokenRow({ token, index }) {
  const hasUsd = token.price !== null;

  return (
    <div className="drow token-row" style={index % 2 !== 0 ? { background: 'rgba(255,255,255,0.015)' } : undefined}>
      <span className="dkey" style={{ display: 'flex', alignItems: 'center', gap: 0, minWidth: 120 }}>
        <span style={{ color: 'var(--text-2)', fontSize: 12 }}>
          {token.name.length > 18 ? token.name.slice(0, 18) + '…' : token.name}
        </span>
        {token.isPriority ? (
          <span style={{ fontSize: 9, background: 'rgba(106,240,176,0.12)', color: 'var(--accent)', padding: '2px 6px', borderRadius: 2, marginLeft: 6 }}>
            {token.symbol}
          </span>
        ) : (
          <span style={{ fontSize: 9, color: 'var(--text-3)', marginLeft: 6 }}>{token.symbol}</span>
        )}
      </span>
      <span className="dval" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
        {hasUsd ? (
          <>
            <span style={{ fontSize: 12 }}>
              <span style={{ color: 'var(--accent)' }}>{fmtUsd(token.inUsd)}</span>
              <span style={{ color: 'var(--text-3)', margin: '0 4px' }}>in</span>
              <span style={{ color: 'var(--red)' }}>{fmtUsd(token.outUsd)}</span>
              <span style={{ color: 'var(--text-3)', margin: '0 4px' }}>out</span>
            </span>
            <span style={{ fontSize: 10, color: 'var(--text-3)' }}>
              {fmtAmt(token.inAmt, token.symbol)} in · {fmtAmt(token.outAmt, token.symbol)} out · {token.txCount} txns
            </span>
          </>
        ) : (
          <>
            <span style={{ fontSize: 12, color: 'var(--text-3)' }}>no price data</span>
            <span style={{ fontSize: 10, color: 'var(--text-3)' }}>
              {fmtAmt(token.inAmt, token.symbol)} in · {fmtAmt(token.outAmt, token.symbol)} out · {token.txCount} txns
            </span>
          </>
        )}
      </span>
    </div>
  );
}
