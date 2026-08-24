export default function Footer() {
  return (
    <footer className="footer">
      <span className="footer-text">Volume · Onchain analytics · {new Date().getFullYear()}</span>
      <div className="footer-links">
        <a href="https://etherscan.io" target="_blank" rel="noreferrer">Etherscan</a>
        <a href="https://docs.etherscan.io/v2-migration" target="_blank" rel="noreferrer">API v2</a>
      </div>
    </footer>
  );
}
