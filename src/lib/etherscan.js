// Etherscan V2 API: single endpoint, chainid param selects network.
//
// action = txlist         normal ETH transfers (user-initiated)
// action = txlistinternal internal ETH transfers (contract-to-wallet,
//                         e.g. DeFi payouts, contract refunds)
// action = tokentx        ERC-20 Transfer events (all tokens)
//
// Returns [] on "no results" rather than throwing — wallet may have
// activity in only one or two of the three categories.
export async function etherscanFetch(cfg, apiKey, action, address) {
  const key = apiKey || 'YourApiKeyToken';
  const url = `${cfg.api}?chainid=${cfg.chainId}&module=account&action=${action}`
    + `&address=${address}`
    + `&startblock=0&endblock=99999999`
    + `&page=1&offset=10000`
    + `&sort=asc`
    + `&apikey=${key}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Network error: HTTP ${res.status}`);
  const data = await res.json();

  if (data.status === '0' && data.message === 'NOTOK') {
    const m = data.result || '';
    if (m.includes('Invalid API Key')) throw new Error('Invalid API key.');
    if (m.includes('rate limit'))      throw new Error('Rate limit hit — wait a moment and retry.');
    if (m.includes('No transactions')) return []; // not an error
    throw new Error(m || 'API error');
  }

  return Array.isArray(data.result) ? data.result : [];
}
