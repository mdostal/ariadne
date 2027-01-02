// Fixture pages for quality-facts-collector (Decision 32, ruling 5):
// controls geometry lessons, check-10 clipped-text lessons, probe parity at scroll 0,
// and SEC privacy / no-leakage verification.
// Unlinked from /v1 and /v2/ so existing fixture-app crawls are unaffected.
import type { HtmlRoutes } from './index.ts';

export const qualityPages: HtmlRoutes = {
  '/v2/quality/controls': `
    <style>
      .qf-drawer {
        position: fixed; top: 0; left: 0; width: 260px; height: 400px;
        background: #222; color: #fff; transform: translateX(-420px);
      }
      .qf-scroller {
        display: flex; gap: 12px; width: 200px; overflow-x: auto;
        border: 1px solid #cbd5e1; padding: 8px; white-space: nowrap;
      }
      .qf-scroller button { flex: 0 0 110px; height: 36px; }
      .qf-stage { position: relative; height: 120px; margin-top: 16px; }
      .qf-under { position: absolute; top: 20px; left: 20px; width: 140px; height: 40px; z-index: 1; }
      .qf-modal {
        position: absolute; top: 0; left: 0; width: 260px; height: 110px;
        background: rgba(15, 23, 42, 0.92); color: #fff; z-index: 20; padding: 12px;
      }
      .qf-modal button { position: absolute; top: 20px; left: 170px; height: 36px; }
      .qf-fab {
        position: fixed; right: 20px; bottom: 20px; width: 52px; height: 52px;
        z-index: 30; font-size: 13px;
      }
      .qf-inline-p { max-width: 480px; line-height: 1.5; margin-top: 16px; }
      .qf-check-row { display: flex; gap: 24px; margin-top: 16px; align-items: center; }
      .qf-check-label { display: inline-flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid #94a3b8; }
      .qf-small-font { font-size: 12px; }
    </style>
    <main>
      <h1>Quality controls lessons</h1>

      <aside class="qf-drawer" aria-label="Off-canvas drawer">
        <button id="drawer-btn" type="button">Drawer Action</button>
      </aside>

      <div class="qf-scroller" aria-label="Horizontal tabs">
        <button id="scroll-vis" type="button">Visible Tab</button>
        <button id="scroll-part" type="button">Partial Tab</button>
        <button id="scroll-off-1" type="button">Far Tab One</button>
        <button id="scroll-off-2" type="button">Offscreen Tab</button>
      </div>

      <div class="qf-stage">
        <button id="covered-btn" class="qf-under" type="button">Under Modal</button>
        <div class="qf-modal" role="dialog" aria-label="Blocking modal">
          <button id="modal-btn" type="button">Modal Action</button>
        </div>
      </div>

      <p class="qf-inline-p">
        Read the <a id="inline-link" href="/v2/quality/clipped">policy details</a> before saving changes.
      </p>

      <div class="qf-check-row">
        <label id="wrap-lbl" class="qf-check-label">
          <input id="wrap-cb" type="checkbox"> Remember me
        </label>
        <label id="for-lbl" for="for-cb" class="qf-check-label">Email alerts</label>
        <input id="for-cb" type="checkbox">
        <button id="tab-btn" type="button" tabindex="0" class="qf-small-font">Small Label</button>
      </div>

      <button id="fab-btn" class="qf-fab" type="button">Help</button>
    </main>
  `,

  '/v2/quality/clipped': `
    <style>
      .qf-clip-x {
        width: 80px; overflow: hidden; white-space: nowrap;
        border: 1px solid #94a3b8; margin-bottom: 12px;
      }
      .qf-clip-y {
        width: 140px; height: 20px; line-height: 20px; overflow: clip;
        border: 1px solid #94a3b8; margin-bottom: 12px;
      }
      .qf-ellipsis {
        width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        border: 1px solid #94a3b8; margin-bottom: 12px;
      }
      .qf-clamp {
        width: 150px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
        overflow: hidden; line-height: 1.4; border: 1px solid #94a3b8; margin-bottom: 12px;
      }
      .qf-carousel {
        width: 180px; overflow-x: auto; display: flex; gap: 16px;
        border: 1px solid #94a3b8; padding: 8px;
      }
      .qf-slide { flex: 0 0 160px; white-space: nowrap; }
      .qf-sr-only {
        position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
        overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
      }
    </style>
    <main>
      <h1>Quality clipped lessons</h1>

      <div id="clip-x" class="qf-clip-x">This horizontal text definitely overflows eighty pixels</div>

      <div id="clip-y" class="qf-clip-y">First line of vertical text followed by a second and third line that get clipped cleanly</div>

      <div id="ellipsis-titled" class="qf-ellipsis" title="Quarterly financial summary report">Quarterly financial summary report</div>

      <div id="ellipsis-untitled" class="qf-ellipsis">Untitled truncated heading without tooltip</div>

      <div id="line-clamp" class="qf-clamp">
        Preview snippet spanning multiple lines so that webkit line clamp hides the third line and beyond cleanly in Chromium.
      </div>

      <div id="carousel-scroller" class="qf-carousel" aria-label="Feature carousel">
        <div class="qf-slide">Slide one visible caption</div>
        <div class="qf-slide">Slide two off-edge caption</div>
      </div>

      <span id="sr-only-text" class="qf-sr-only">Screen reader only text should never be reported as clipped</span>
      <a href="/v2/quality/controls">Back to controls</a>
    </main>
  `,

  '/v2/quality/probe-parity': `
    <style>
      .pp-small { width: 16px; height: 16px; padding: 0; font-size: 10px; line-height: 16px; }
      .pp-overlap-wrap { position: relative; height: 60px; margin-top: 16px; }
      .pp-ov-a { position: absolute; left: 10px; top: 10px; width: 100px; height: 44px; }
      .pp-ov-b { position: absolute; left: 70px; top: 10px; width: 100px; height: 44px; }
      .pp-clip { width: 70px; overflow: hidden; white-space: nowrap; margin-top: 16px; }
      .pp-ellip { width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 12px; }
      .pp-clamp { width: 140px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin-top: 12px; }
      .pp-label { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 12px; margin-top: 12px; box-sizing: border-box; }
      .pp-scroller { display: flex; gap: 2px; width: 150px; overflow-x: auto; margin-top: 12px; white-space: nowrap; }
      .pp-scroller button { flex: 0 0 60px; height: 44px; padding: 0; }
      .pp-clamp2 { width: 160px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin-top: 12px; line-height: 18px; }
      .pp-ellip-t { width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 12px; }
      .pp-drawer { position: fixed; top: 0; left: 0; width: 220px; height: 300px; background: #222; transform: translateX(-400px); }
      .pp-drawer button { width: 120px; height: 44px; }
      .pp-stage { position: relative; height: 90px; margin-top: 12px; }
      .pp-under { position: absolute; top: 10px; left: 10px; width: 120px; height: 44px; }
      .pp-modal { position: absolute; top: 0; left: 0; width: 240px; height: 80px; background: rgba(15, 23, 42, 0.92); z-index: 5; }
      .pp-modal button { position: absolute; top: 18px; left: 120px; width: 100px; height: 44px; }
    </style>
    <main>
      <h1>Probe parity fixture</h1>
      <button id="pp-tiny" class="pp-small" type="button">x</button>
      <div class="pp-overlap-wrap">
        <button id="pp-ov-a" class="pp-ov-a" type="button">Alpha</button>
        <button id="pp-ov-b" class="pp-ov-b" type="button">Beta</button>
      </div>
      <p>Check the <a id="pp-inline" href="/v2/quality/clipped">inline link</a> inside prose.</p>
      <label class="pp-label"><input id="pp-cb" type="checkbox"> Subscribe</label>
      <div id="pp-clip" class="pp-clip">Overflowing text clipped horizontally here</div>
      <div id="pp-ellip" class="pp-ellip">Ellipsis without title attribute text</div>
      <div id="pp-clamp" class="pp-clamp">Clamped preview text that wraps onto three or more lines inside a narrow container.</div>
      <div class="pp-scroller" aria-label="Tight tabs">
        <button id="pp-t1" class="pp-tab" type="button">One</button>
        <button id="pp-t2" class="pp-tab" type="button">Two</button>
        <button id="pp-t3" class="pp-tab" type="button">Three</button>
        <button id="pp-t4" class="pp-tab" type="button">Four</button>
      </div>
      <div id="pp-clamp2" class="pp-clamp2"><b>Bold lead</b> and then a long tail of ordinary text that keeps going well past the second line of the clamp so it is cut.</div>
      <div id="pp-ellip-t" class="pp-ellip-t" title="Ellipsis with a full title text">Ellipsis with a full title text</div>
      <aside class="pp-drawer" aria-label="Drawer"><button id="pp-drawer-btn" type="button">Drawer</button></aside>
      <div class="pp-stage">
        <button id="pp-under" class="pp-under" type="button">Under</button>
        <div class="pp-modal" role="dialog" aria-label="Modal"><button id="pp-modal-btn" type="button">Modal</button></div>
      </div>
      <p>Two <a id="pp-inline2" href="/v2/quality/controls">inline</a> links in <a id="pp-inline3" href="/v2/quality/sec">one sentence</a> here.</p>
      <label class="pp-label"><input id="pp-cb2" type="checkbox"> Second</label>
      <input id="pp-cb3" type="checkbox" aria-label="Bare checkbox">
    </main>
  `,

  '/v2/quality/sec': `
    <style>
      .sec-account {
        width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        color: #aaaaaa; background: #ffffff; padding: 4px;
      }
      .sec-email-btn { color: #b0b0b0; background: #ffffff; border: 1px solid #ddd; padding: 4px 8px; margin-top: 8px; }
      .sec-url-link { color: #c0c0c0; }
      .sec-gradient {
        background: linear-gradient(90deg, #ffffff 0%, #cccccc 100%);
        color: #777777; padding: 6px; margin-top: 12px; width: 240px;
      }
    </style>
    <main>
      <h1>Account security fixture</h1>
      <div id="account-menu" class="sec-account" title="alice+clerk_test@example.com">alice+clerk_test@example.com</div>
      <button id="account-btn" class="sec-email-btn" type="button">alice+clerk_test@example.com</button>
      <p><a id="reset-link" class="sec-url-link" href="/reset?token=query-secret-666">https://example.com/reset?token=query-secret-666</a></p>
      <label for="api-key-input">API Key</label>
      <input id="api-key-input" type="text" value="secret-input-val-42">
      <div id="gradient-note" class="sec-gradient">Gradient background status label</div>
      <a href="/v2/quality/controls">Controls</a>
    </main>
    <script>
      document.cookie = 'session_secret=cookie-secret-999; path=/';
      try {
        localStorage.setItem('auth_token', 'local-secret-888');
        sessionStorage.setItem('csrf_token', 'session-secret-777');
      } catch (e) {}
    </script>
  `,

  // PANT-4994: each generated-page tell once (ids t-*), beside a near miss that must not count (ids n-*).
  '/v2/quality/tells': `
    <style>
      :root { --ease-out: cubic-bezier(0.22, 1, 0.36, 1); }
      body { font-family: system-ui, sans-serif; }
      .t-eyebrow { text-transform: uppercase; letter-spacing: 0.12em; font-size: 12px; margin: 0 0 8px; }
      .t-section h2 { font-size: 28px; margin: 0 0 16px; }
      .t-grad { background-image: linear-gradient(90deg, #7c3aed, #db2777); -webkit-background-clip: text; background-clip: text; color: transparent; }
      .n-grad { background-image: linear-gradient(90deg, #e0e7ff, #fce7f3); padding: 8px; }
      .t-side { border-left: 4px solid #2563eb; border-radius: 8px; padding: 12px; margin: 8px 0; }
      .t-inset { box-shadow: inset 3px 0 0 #f59e0b; border-radius: 6px; padding: 12px; margin: 8px 0; }
      .n-side { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; margin: 8px 0; }
      .n-square { border-left: 4px solid #2563eb; padding: 12px; margin: 8px 0; }
      .t-all { transition: all 0.2s ease-out; }
      .t-noprop { transition: 0.3s; }
      .n-opacity { transition: opacity 0.2s var(--ease-out); }
      .t-easein { transition: transform 0.2s ease-in; }
      .n-easeinout { transition: transform 0.2s ease-in-out; }
      .t-var { transition: opacity 0.2s var(--ease-out-quint); }
      .n-var { transition: opacity 0.2s var(--ease-spring, ease); }
      .t-mono { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
      .t-card { border-radius: 12px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2); padding: 16px; width: 420px; min-height: 64px; margin: 8px 0; }
      .t-card .t-card { width: 300px; }
    </style>
    <main>
      <h1>Quality tells lessons</h1>
      <section class="t-section">
        <p id="t-eyebrow" class="t-eyebrow">New release</p>
        <h2>Ship it faster</h2>
      </section>
      <h2 id="t-grad" class="t-grad">Gradient headline</h2>
      <div id="n-grad" class="n-grad">Gradient background only</div>
      <div id="t-side" class="t-side">A note with a side bar</div>
      <div id="t-inset" class="t-inset">A note with an inset bar</div>
      <div id="n-side" class="n-side">A note with a full border</div>
      <div id="n-square" class="n-square">A square quote with a side bar</div>
      <p><span id="t-all" class="t-all">all</span> <span id="t-noprop" class="t-noprop">no property</span>
        <span id="n-opacity" class="n-opacity">opacity</span></p>
      <p><span id="t-easein" class="t-easein">ease in</span> <span id="n-easeinout" class="n-easeinout">ease in out</span></p>
      <p><span id="t-var" class="t-var">undefined easing</span> <span id="n-var" class="n-var">fallback easing</span></p>
      <p><span id="t-mono" class="t-mono">Status</span> <code id="n-code">npm test</code>
        <span id="n-mono-data" class="t-mono">1,204.55</span></p>
      <div id="t-card-outer" class="t-card">Outer card
        <div id="t-card-inner" class="t-card">Inner card</div>
      </div>
      <a href="/v2/quality/controls">Back to controls</a>
      <p><span id="n-eyebrow" class="t-eyebrow">Footer note</span></p>
    </main>
  `,
};
