import Link from "next/link";

const steps = [
  { n: "01", title: "Sign", body: "Your wallet signs a typed EIP-712 intent: token, recipient, amount, nonce and deadline. Nothing is broadcast and no gas is spent." },
  { n: "02", title: "Relay", body: "The signed intent is encrypted in your browser to the relay's public key, then decrypted, verified and simulated by the ZKmall relay." },
  { n: "03", title: "Settle", body: "The relayer submits and pays for the transaction. The settlement contract checks your signature and moves tokens straight from you to the recipient." },
];

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="wrap hero-grid">
          <div className="hero-copy reveal">
            <p className="eyebrow">Confidential transaction relay for Elysium</p>
            <h1>Send assets.<br />Let ZKmall handle the gas.</h1>
            <p className="lede">Sign encrypted transaction requests and let ZKmall execute them on Elysium.</p>
            <div className="cta-row">
              <Link href="/app" className="btn btn-primary">Launch app</Link>
              <Link href="#how" className="btn btn-ghost">How it works</Link>
            </div>
          </div>
          <div className="hero-art reveal">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/hero.webp" alt="ZKmall: a glowing orb held in an open hand" width={1544} height={1019} />
          </div>
        </div>
      </section>

      <section id="how" className="section">
        <div className="wrap">
          <h2 className="section-title">Authorization is yours.<br />Execution is ours.</h2>
          <ol className="steps">
            {steps.map((s) => (
              <li key={s.n} className="step">
                <span className="step-n">{s.n}</span>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section section-ivory">
        <div className="wrap benefits">
          <div>
            <h3>No gas to send</h3>
            <p>The relayer pays for settlement. You only sign. A one-time token approval is a normal transaction that your wallet pays for.</p>
          </div>
          <div>
            <h3>Non-custodial</h3>
            <p>Tokens move directly from your wallet to the recipient. The contract never holds funds and its owner cannot move them.</p>
          </div>
          <div>
            <h3>Tamper-evident</h3>
            <p>Every signed field is bound to this chain and contract. Change one value, reuse a nonce or miss the deadline and settlement fails.</p>
          </div>
        </div>
      </section>

      <section id="privacy" className="section">
        <div className="wrap privacy">
          <h2 className="section-title">What stays private, and what doesn&apos;t.</h2>
          <div className="privacy-grid">
            <div className="privacy-col">
              <h3>Protected</h3>
              <ul>
                <li>Your instruction is encrypted end-to-end between your browser and the relay (ECDH P-256, HKDF, AES-256-GCM), on top of HTTPS.</li>
                <li>Pending transfers are not visible in a public mempool before the relayer submits them.</li>
              </ul>
            </div>
            <div className="privacy-col">
              <h3>Not hidden</h3>
              <ul>
                <li>The relay operator decrypts and sees your instruction in order to execute it.</li>
                <li>Once settled, sender, recipient, token and amount are public on-chain like any transfer.</li>
                <li>ZKmall does not use zero-knowledge proofs, hide balances or make transfers anonymous.</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="section closing">
        <div className="wrap closing-inner">
          <h2>Ready when your wallet is.</h2>
          <Link href="/app" className="btn btn-primary">Launch app</Link>
        </div>
      </section>
    </>
  );
}
