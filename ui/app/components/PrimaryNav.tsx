"use client";
// Primary tabs (G1 shell): Crawl sets and Progress. The active one has aria-current="page".
import { usePathname } from "next/navigation";

export function PrimaryNav({ running }: { running: number }) {
  const path = usePathname() ?? "/";
  const setsActive = path === "/" || path.startsWith("/sets") || path.startsWith("/snapshots");
  const progressActive = path.startsWith("/progress") || path.startsWith("/jobs");
  return (
    <nav className="primary-nav" aria-label="Primary">
      <ul>
        <li>
          <a className="tab" href="/" aria-current={setsActive ? "page" : undefined}>
            Crawl sets
          </a>
        </li>
        <li>
          <a className="tab" href="/progress" aria-current={progressActive ? "page" : undefined}>
            {running > 0 ? `Progress · ${running} running` : "Progress"}
          </a>
        </li>
      </ul>
    </nav>
  );
}
