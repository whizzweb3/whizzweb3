import { labelFor } from './knownAddresses.js';

// Aggregates ETH (normal + internal) and token transfers by the address on
// the other side of each transfer, so "volume" reads as "who with" instead
// of just "how much".
export function buildCounterparties(normalTxns, internalTxns, tokenTxns, address, ethUsd, tokenPrices) {
  const addr = address.toLowerCase();
  const map = new Map();

  function touch(cp) {
    if (!map.has(cp)) {
      map.set(cp, { address: cp, inUsd: 0, outUsd: 0, txCount: 0, hasUsd: false });
    }
    return map.get(cp);
  }

  function addEth(txns) {
    for (const tx of txns) {
      if (tx.isError === '1') continue;
      const from = (tx.from || '').toLowerCase();
      const to   = (tx.to   || '').toLowerCase();
      if (from !== addr && to !== addr) continue;
      const cp = from === addr ? to : from;
      if (!cp || cp === addr) continue;

      const val = Number(BigInt(tx.value || '0')) / 1e18;
      const t = touch(cp);
      t.txCount++;
      if (ethUsd) {
        t.hasUsd = true;
        const usd = val * ethUsd;
        if (from === addr) t.outUsd += usd; else t.inUsd += usd;
      }
    }
  }

  addEth(normalTxns);
  addEth(internalTxns);

  for (const tx of tokenTxns) {
    const from = (tx.from || '').toLowerCase();
    const to   = (tx.to   || '').toLowerCase();
    if (from !== addr && to !== addr) continue;
    const cp = from === addr ? to : from;
    if (!cp || cp === addr) continue;

    const contract = (tx.contractAddress || '').toLowerCase();
    const decimals = Math.max(0, Math.min(36, parseInt(tx.tokenDecimal || '18')));
    const amount = Number(BigInt(tx.value || '0')) / Math.pow(10, decimals);
    const price = tokenPrices[contract] ?? null;

    const t = touch(cp);
    t.txCount++;
    if (price !== null) {
      t.hasUsd = true;
      const usd = amount * price;
      if (from === addr) t.outUsd += usd; else t.inUsd += usd;
    }
  }

  const all = Array.from(map.values()).map((t) => ({
    ...t,
    totalUsd: t.inUsd + t.outUsd,
    label: labelFor(t.address),
  }));

  all.sort((a, b) => {
    if (a.hasUsd !== b.hasUsd) return a.hasUsd ? -1 : 1;
    if (b.totalUsd !== a.totalUsd) return b.totalUsd - a.totalUsd;
    return b.txCount - a.txCount;
  });

  return all;
}
