import Link from "next/link";
import { Logo } from "./Logo";

export function Nav() {
  return (
    <header className="nav">
      <div className="wrap nav-inner">
        <Link href="/" className="brand" aria-label="ZKmall home"><Logo size={28} /> <span>ZKmall</span></Link>
        <nav className="nav-links">
          <Link href="/#how">How it works</Link>
          <Link href="/activity">Activity</Link>
          <Link href="/app" className="btn btn-primary btn-sm">Launch app</Link>
        </nav>
      </div>
    </header>
  );
}
