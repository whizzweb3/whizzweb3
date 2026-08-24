// Curated, verified against Etherscan's public name tags — kept small and
// high-confidence rather than broad and risky. Anything not in here just
// renders as a shortened address with no label.
export const KNOWN_ADDRESSES = {
  '0x7a250d5630b4cf539739df2c5dacb4c659f2488d': 'Uniswap V2: Router 2',
  '0xe592427a0aece92de3edee1f18e0157c05861564': 'Uniswap V3: Router',
  '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad': 'Uniswap: Universal Router',
  '0x1111111254fb6c44bac0bed2854e76f90643097d': '1inch: Aggregation Router V4',
  '0xdef1c0ded9bec7f1a1670819833240f027b25eff': '0x: Exchange Proxy',
  '0x00000000006c3852cbef3e08e8df289169ede581': 'OpenSea: Seaport 1.1',
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': 'Wrapped Ether (WETH)',
  '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2': 'Aave: Pool V3',
  '0x71660c4005ba85c37ccec55d0c4493e66fe775d3': 'Coinbase 1',
  '0x28c6c06298d514db089934071355e5743bf21d60': 'Binance 14',
  '0x2910543af39aba0cd09dbb2d50200b3e800a63d2': 'Kraken 1',
  '0x0000000000000000000000000000000000000000': 'Null Address (Burn/Mint)',
};

export function labelFor(address) {
  return KNOWN_ADDRESSES[address.toLowerCase()] || null;
}
