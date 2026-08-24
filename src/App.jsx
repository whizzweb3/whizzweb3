import { useEffect, useState } from 'react';
import Topbar from './components/Topbar.jsx';
import Hero from './components/Hero.jsx';
import ChainTabs from './components/ChainTabs.jsx';
import AddressInput from './components/AddressInput.jsx';
import Footer from './components/Footer.jsx';
import Idle from './components/Stage/Idle.jsx';
import Loading from './components/Stage/Loading.jsx';
import ErrorBox from './components/Stage/ErrorBox.jsx';
import Results from './components/Stage/Results.jsx';
import { CHAINS } from './lib/chains.js';
import { isAddr, norm } from './lib/validate.js';
import { fetchEthPrice, fetchTokenPrices } from './lib/coingecko.js';
import { etherscanFetch } from './lib/etherscan.js';
import { calcEthFlow, calcTokenFlow } from './lib/calc.js';

const API_KEY = import.meta.env.VITE_ETHERSCAN_API_KEY || 'YourApiKeyToken';

export default function App() {
  const [chain, setChain] = useState('ethereum');
  const [addrInput, setAddrInput] = useState('');
  const [inputError, setInputError] = useState(false);
  const [stage, setStage] = useState({ kind: 'idle' });
  const [ethUsd, setEthUsd] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchEthPrice().then(setEthUsd);
  }, []);

  useEffect(() => {
    setInputError(addrInput.length > 0 && !isAddr(addrInput));
  }, [addrInput]);

  async function go() {
    const raw = addrInput.trim();
    if (!isAddr(raw)) {
      setInputError(true);
      setStage({ kind: 'error', label: 'Invalid address', message: 'Enter a valid 42-character EVM address (0x…).' });
      return;
    }

    const address = norm(raw);
    const cfg = CHAINS[chain];
    setBusy(true);
    setStage({ kind: 'loading' });

    try {
      const [normalTxns, internalTxns, tokenTxns, price] = await Promise.all([
        etherscanFetch(cfg, API_KEY, 'txlist', address),
        etherscanFetch(cfg, API_KEY, 'txlistinternal', address),
        etherscanFetch(cfg, API_KEY, 'tokentx', address),
        fetchEthPrice(),
      ]);
      setEthUsd(price);

      if (!normalTxns.length && !internalTxns.length && !tokenTxns.length) {
        setStage({ kind: 'idle', glyph: '◌', text: `No activity found for this wallet on ${cfg.name}` });
        return;
      }

      const contracts = [...new Set(
        tokenTxns.map((t) => (t.contractAddress || '').toLowerCase()).filter(Boolean)
      )];
      const tokenPrices = await fetchTokenPrices(contracts);

      const normalEth   = calcEthFlow(normalTxns, address);
      const internalEth = calcEthFlow(internalTxns, address);
      const tokenData   = calcTokenFlow(tokenTxns, address, tokenPrices);

      setStage({
        kind: 'results',
        address, cfg, normalEth, internalEth, tokenData,
        normalTxns, internalTxns, tokenTxns, tokenPrices,
      });
    } catch (err) {
      setStage({ kind: 'error', label: 'Error', message: err.message });
      console.error('[Volume]', err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="orb orb-1"></div>
      <div className="orb orb-2"></div>

      <div className="shell">
        <Topbar />
        <Hero />
        <ChainTabs chain={chain} onChange={setChain} />
        <AddressInput
          value={addrInput}
          onChange={setAddrInput}
          onSubmit={go}
          error={inputError}
          disabled={busy}
        />

        <div id="stage">
          {stage.kind === 'idle' && <Idle text={stage.text} glyph={stage.glyph} />}
          {stage.kind === 'loading' && <Loading />}
          {stage.kind === 'error' && <ErrorBox label={stage.label} message={stage.message} />}
          {stage.kind === 'results' && (
            <Results
              address={stage.address}
              cfg={stage.cfg}
              normalEth={stage.normalEth}
              internalEth={stage.internalEth}
              tokenData={stage.tokenData}
              normalTxns={stage.normalTxns}
              internalTxns={stage.internalTxns}
              tokenTxns={stage.tokenTxns}
              tokenPrices={stage.tokenPrices}
              ethUsd={ethUsd}
            />
          )}
        </div>

        <Footer />
      </div>
    </>
  );
}
