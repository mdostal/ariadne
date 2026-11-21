// The app shell (G1 brief, "Shell — App shell"): skip link, banner with the primary tabs, the
// running-jobs indicator and the loopback tag, then main. Every page renders dynamically: proxy.ts
// puts a fresh CSP nonce on each request, and Next stamps it on its own scripts while rendering.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Icon } from "./components/Icon";
import { PrimaryNav } from "./components/PrimaryNav";
import { readApi } from "@/lib/read";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ariadne",
  description: "Loopback-only UI for Ariadne: crawl sets, states and their measurements.",
};

function runningJobs(): number {
  try {
    return readApi().listJobs({ active: true }).length;
  } catch {
    return 0;
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the request makes the render dynamic, so every response carries its own nonce.
  await headers();
  const running = runningJobs();
  const port = process.env.PORT || "3200";
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <div className="shell">
          <header className="topbar">
            <a className="brand" href="/">
              <span className="eyebrow">Pantheon</span>
              <span className="brand-name">Ariadne</span>
            </a>
            <PrimaryNav running={running} />
            <div className="topbar-right">
              {running > 0 && (
                <a className="badge badge-running" href="/progress">
                  <Icon name="play" />
                  {running === 1 ? "1 job running" : `${running} jobs running`}
                </a>
              )}
              <span className="loopback-tag">loopback only · 127.0.0.1:{port}</span>
            </div>
          </header>
          <main id="main" className="page" tabIndex={-1}>
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
