export function PreviewBanner() {
  return <div className="preview-banner" role="status">Design preview — not live. No relay, wallet or blockchain connection. Transactions are disabled.</div>;
}

export function PreviewPanel({ title }: { title: string }) {
  return (
    <div className="panel" data-testid="preview-panel">
      <div className="panel-head"><h1>{title}</h1><span className="chip chip-warn">Not live</span></div>
      <p>This is a frontend-only preview of ZKmall. Wallet connection, relaying and on-chain activity are turned off here, and nothing on this page is a real transaction.</p>
      <p className="muted">The working flow (sign → encrypt → relay → settle) currently runs only on a local test network. It is not deployed to Elysium yet.</p>
    </div>
  );
}
