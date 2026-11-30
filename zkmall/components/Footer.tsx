import Link from "next/link";
import { Logo } from "./Logo";

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer-inner">
        <div className="brand"><Logo size={18} /> <span>ZKmall</span></div>
        <p className="muted">Confidential transaction relay for Elysium. Local MVP — not production software, not audited.</p>
        <nav className="footer-links">
          <Link href="/app">App</Link>
          <Link href="/activity">Activity</Link>
          <Link href="/#privacy">Privacy boundaries</Link>
        </nav>
      </div>
    </footer>
  );
}
