// Priority tokens shown first in the table regardless of volume
export const PRIORITY_SYMBOLS = new Set(['USDC', 'USDT', 'DAI', 'WETH', 'WBTC', 'BUSD', 'STETH', 'CBETH']);

// Works for both normal and internal tx arrays
export function calcEthFlow(txns, address) {
  const addr = address.toLowerCase();
  let inWei = 0n, outWei = 0n, count = 0;
  let firstTx = null, lastTx = null;

  for (const tx of txns) {
    count++;
    if (!firstTx) firstTx = tx;
    lastTx = tx;
    if (tx.isError === '1') continue;

    const val  = BigInt(tx.value || '0');
    const from = (tx.from || '').toLowerCase();
    const to   = (tx.to   || '').toLowerCase();

    if (from === addr) outWei += val;
    if (to === addr && from !== addr) inWei += val;
  }

  return {
    count,
    inEth:  Number(inWei)  / 1e18,
    outEth: Number(outWei) / 1e18,
    firstTx,
    lastTx,
  };
}

export function calcTokenFlow(tokenTxns, address, tokenPrices) {
  const addr = address.toLowerCase();

  // Map: contractAddress → token data accumulator
  const tokenMap = new Map();

  let totalInUsd  = 0;
  let totalOutUsd = 0;
  let txCount     = 0;
  const unpricedSymbols = new Set();

  for (const tx of tokenTxns) {
    txCount++;
    const from     = (tx.from || '').toLowerCase();
    const to       = (tx.to   || '').toLowerCase();
    const contract = (tx.contractAddress || '').toLowerCase();
    const symbol   = (tx.tokenSymbol || '???').trim();
    const name     = (tx.tokenName   || symbol).trim();
    const decimals = Math.max(0, Math.min(36, parseInt(tx.tokenDecimal || '18')));
    const rawVal   = BigInt(tx.value || '0');
    const amount   = Number(rawVal) / Math.pow(10, decimals);
    const price    = tokenPrices[contract] ?? null;

    const isOut = from === addr;
    const isIn  = to === addr && !isOut;
    if (!isIn && !isOut) continue; // irrelevant transfer

    if (!tokenMap.has(contract)) {
      tokenMap.set(contract, {
        symbol, name, contract,
        inAmt: 0, outAmt: 0,
        inUsd: 0, outUsd: 0,
        txCount: 0,
        price,
        isPriority: PRIORITY_SYMBOLS.has(symbol.toUpperCase()),
      });
    }

    const t = tokenMap.get(contract);
    t.txCount++;

    if (isIn)  { t.inAmt  += amount; }
    if (isOut) { t.outAmt += amount; }

    if (price !== null) {
      const usd = amount * price;
      if (isIn)  { t.inUsd  += usd; totalInUsd  += usd; }
      if (isOut) { t.outUsd += usd; totalOutUsd += usd; }
    } else {
      unpricedSymbols.add(symbol);
    }
  }

  // Build sorted list:
  // 1. Priority tokens (USDC, USDT, DAI, WETH…) by USD volume desc
  // 2. Other priced tokens by USD volume desc
  // 3. Unpriced tokens by tx count desc
  const all = Array.from(tokenMap.values()).map((t) => ({
    ...t,
    totalUsd: t.inUsd + t.outUsd,
    totalAmt: t.inAmt + t.outAmt,
  }));

  const priority = all.filter((t) => t.isPriority).sort((a, b) => b.totalUsd - a.totalUsd);
  const priced   = all.filter((t) => !t.isPriority && t.price !== null).sort((a, b) => b.totalUsd - a.totalUsd);
  const unpriced = all.filter((t) => !t.isPriority && t.price === null).sort((a, b) => b.txCount - a.txCount);

  const tokenList = [...priority, ...priced, ...unpriced];

  return {
    txCount,
    totalInUsd,
    totalOutUsd,
    tokenList, // ALL tokens — no cap
    unpricedCount: unpriced.length,
    unpricedSymbols: [...unpricedSymbols].slice(0, 8),
  };
}
