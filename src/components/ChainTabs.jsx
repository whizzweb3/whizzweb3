import { CHAINS } from '../lib/chains.js';

export default function ChainTabs({ chain, onChange }) {
  return (
    <div className="chain-tabs">
      {Object.entries(CHAINS).map(([key, cfg]) => (
        <button
          key={key}
          className={`tab${chain === key ? ' active' : ''}`}
          onClick={() => onChange(key)}
        >
          <span className={`tab-icon ${cfg.pill}-icon`}>Ξ</span>
          {cfg.name}
        </button>
      ))}
    </div>
  );
}
