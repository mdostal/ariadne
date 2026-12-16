// The app shell (pass 1 of the own-UI redesign, option C "Inbox first"): skip link; a 56 px banner with
// the Ariadne lockup (the mark alone on a phone), the primary tabs Inbox · Sets · Jobs (the Jobs tab
// carries the running count that used to be a separate pill), the Go to box (Ctrl K, navigation only)
// and the loopback tag (in the footer below 1100 px); then main. Every page renders dynamically: proxy.ts
// puts a fresh CSP nonce on each request, and Next stamps it on its own scripts while rendering.
//
// Fonts are self-hosted (@fontsource-variable, OFL; licences in licenses/fonts and THIRD_PARTY_NOTICES.md): the CSP allows
// font-src 'self' only, so Google Fonts would be blocked at run time.
import type { Metadata } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/jost/wght.css";
import "@fontsource-variable/source-sans-3/wght.css";
import "@fontsource-variable/source-code-pro/wght.css";
import { GoTo } from "./components/GoTo";
import { Icon } from "./components/Icon";
import { LogoLockup, LogoMark } from "./components/Logo";
import { PrimaryNav } from "./components/PrimaryNav";
import { loadInbox } from "@/lib/inbox";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ariadne",
  description: "Loopback-only UI for Ariadne: crawl sets, states and their measurements.",
};

function counts(): { inbox: number | null; sets: number | null; running: number } {
  const inbox = loadInbox();
  if (inbox.kind !== "ok") return { inbox: null, sets: null, running: 0 };
  return { inbox: inbox.total, sets: inbox.setCount, running: inbox.runningCount };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the request makes the render dynamic, so every response carries its own nonce.
  await headers();
  const { inbox, sets, running } = counts();
  const port = process.env.PORT || "3200";
  const loopback = (
    <span className="loopback-tag">
      <Icon name="lock" size={12} />
      loopback only · 127.0.0.1:{port}
    </span>
  );
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <div className="shell">
          <header className="topbar">
            <a className="brand" href="/">
              <LogoLockup />
              <LogoMark />
              <span className="sr-only">Ariadne</span>
            </a>
            <PrimaryNav inbox={inbox} sets={sets} running={running} />
            <div className="topbar-right">
              <GoTo />
              {loopback}
            </div>
          </header>
          <main id="main" className="page" tabIndex={-1}>
            {children}
          </main>
          <footer className="shell-foot">{loopback}</footer>
        </div>
      </body>
    </html>
  );
}
