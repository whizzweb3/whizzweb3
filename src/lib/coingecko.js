// Known stablecoins — always $1 even if CoinGecko misses them
export const STABLECOIN_CONTRACTS = new Set([
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', // USDC
  '0xdac17f958d2ee523a2206206994597c13d831ec7', // USDT
  '0x6b175474e89094c44da98b954eedeac495271d0f', // DAI
  '0x4fabb145d64652a948d72533023f6e7a623c7c53', // BUSD
  '0x8e870d67f660d95d5be530380d0ec0bd388289e1', // PAX
  '0x0000000000085d4780b73119b644ae5ecd22b376', // TUSD
]);

export async function fetchEthPrice() {
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd');
    const d = await r.json();
    return d?.ethereum?.usd || null;
  } catch (_) {
    return null;
  }
}

// Batched in chunks of 30 (free tier limit)
export async function fetchTokenPrices(contractAddresses) {
  const prices = {};

  for (const addr of contractAddresses) {
    if (STABLECOIN_CONTRACTS.has(addr)) prices[addr] = 1.0;
  }

  const needPricing = contractAddresses.filter((a) => !prices[a]);
  if (!needPricing.length) return prices;

  const chunks = [];
  for (let i = 0; i < needPricing.length; i += 30)
    chunks.push(needPricing.slice(i, i + 30));

  await Promise.all(chunks.map(async (chunk) => {
    try {
      const url = `https://api.coingecko.com/api/v3/simple/token_price/ethereum`
        + `?contract_addresses=${chunk.join(',')}&vs_currencies=usd`;
      const r = await fetch(url);
      const d = await r.json();
      for (const [addr, val] of Object.entries(d)) {
        if (val?.usd) prices[addr.toLowerCase()] = val.usd;
      }
    } catch (_) {}
  }));

  return prices;
}
