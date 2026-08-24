export function fmtUsd(n) {
  if (n == null || isNaN(n) || n === 0) return '$0';
  if (n >= 1_000_000_000) return '$' + (n / 1_000_000_000).toFixed(2) + 'B';
  if (n >= 1_000_000)     return '$' + (n / 1_000_000).toFixed(2) + 'M';
  if (n >= 1_000)         return '$' + n.toLocaleString('en', { maximumFractionDigits: 0 });
  return '$' + n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtAmt(n, symbol) {
  if (n === 0) return `0 ${symbol}`;
  let s;
  if (n >= 1_000_000)  s = (n / 1_000_000).toFixed(2)  + 'M';
  else if (n >= 1_000) s = (n / 1_000).toFixed(2)       + 'K';
  else if (n >= 1)     s = n.toLocaleString('en', { maximumFractionDigits: 4 });
  else                 s = n.toLocaleString('en', { maximumFractionDigits: 6 });
  return `${s} ${symbol}`;
}

export function fmtEth(n) {
  if (n === 0) return '0 ETH';
  if (n >= 1000) return n.toLocaleString('en', { maximumFractionDigits: 2 }) + ' ETH';
  if (n >= 1)    return n.toLocaleString('en', { maximumFractionDigits: 4 }) + ' ETH';
  return n.toLocaleString('en', { maximumFractionDigits: 6 }) + ' ETH';
}

export function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(parseInt(ts) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function shortHash(h) {
  return h ? h.slice(0, 8) + '…' + h.slice(-6) : '—';
}
