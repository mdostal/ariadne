// Next calls register() once when the UI server process starts (story motion-offer-page, D8, D24). In the nodejs
// runtime it starts the motion demo host (src/motion/demo-host.ts) in this same process: a second listener on
// 127.0.0.1 with an ephemeral port, a different origin from the app, that serves the pinned catalogue's demos to the
// offer page's sandboxed frames. It publishes its origin in ARIADNE_MOTION_DEMO_ORIGIN, from which the app's CSP gains
// frame-src (lib/security-headers.ts) and the offer page builds each frame's src. If it cannot start, the app runs
// without it: frame-src stays 'none' and the page says the demos are off. The host's code and the frame assets it
// serves live outside ui/ (test/ui-guard-exceptions.ts MOTION_DEMO_HOST).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { ensureDemoHost } = await import("../src/motion/demo-host.ts");
  try {
    await ensureDemoHost();
  } catch (e) {
    process.stderr.write(`ariadne-ui: the motion demo host did not start (${e instanceof Error ? e.message.slice(0, 200) : "error"}); demos are off\n`);
  }
}
