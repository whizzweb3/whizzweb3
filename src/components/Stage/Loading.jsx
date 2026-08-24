export default function Loading() {
  return (
    <div className="loading">
      <div className="spinner"></div>
      <div className="loading-steps">
        <div className="step">→ fetching normal ETH transactions</div>
        <div className="step">→ fetching internal ETH transfers</div>
        <div className="step">→ fetching all ERC-20 token transfers</div>
      </div>
    </div>
  );
}
