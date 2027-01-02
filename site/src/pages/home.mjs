// The landing page.
import { SITE, ICON, foldSvg } from '../templates.mjs';

export function homeBody(b, hl, { caseCount = 0 } = {}) {
  // Each screenshot links to the full-size file, for reading on a phone.
  const img = (name, w, h, alt) =>
    `<a href="${b}img/${name}.webp"><img src="${b}img/${name}.webp" width="${w}" height="${h}" alt="${alt}" loading="lazy" decoding="async"></a>`;
  const cmd = (s) => `<pre class="cmd" tabindex="0"><code class="language-sh">${hl(s, 'sh')}</code></pre>`;
  const quick = `git clone https://github.com/mdostal/ariadne.git
cd ariadne
npm ci
npx playwright install chromium

# Try it on the bundled sample app, on your machine only
npm run demo

# Map: crawl your own running app at two sizes
npx ariadne crawl --config my-app.json --viewports desktop,mobile

# Score: 0-100 per screen, and why
npx ariadne digest --config my-app.json runs/<snapshot-id> --md digest.md

# Chart: the app as one graph, as a static site
npx ariadne chart runs/<snapshot-id> --out chart/ --config my-app.json

# Review UI (127.0.0.1 only); measure fills in its counts and flow times
npx ariadne measure <set-id>
npm --prefix ui ci && npm --prefix ui run build
npx ariadne ui`;
  const config = `{
  "target": "my-app",
  "startUrl": "http://localhost:3000/",
  "role": { "name": "signed-out" }
}`;

  return `<section class="hero" aria-labelledby="hero-title">
 <div class="wrap">
  <div class="fold">
   ${foldSvg('fold')}
   <button class="replay" type="button" data-replay="fold">Replay the fold</button>
  </div>
  <div>
   <a class="release" href="${SITE.release}"><i></i>Release ${SITE.version} · MIT · open source</a>
   <h1 id="hero-title">Walk the whole app <span class="thread">before your users do</span></h1>
   <p class="lead">Ariadne crawls a running web app, as the role and at the screen sizes you choose. It records each screen it reaches and every control on it, scores how complex each screen is, and charts the app as one graph. Then it guides people and agents through it, and tells you what each release changed.</p>
   <div class="cta">
    <a class="btn btn-solid" href="#quickstart">Get started</a>
    <a class="btn btn-line" href="${b}docs/">Read the docs</a>
    <a class="btn btn-line" href="${SITE.repo}">${ICON.github}View on GitHub</a>
   </div>
  </div>
 </div>
</section>

<section class="band" id="what" aria-labelledby="what-title">
 <div class="wrap">
  <p class="eyebrow">What it does</p>
  <h2 id="what-title">One thread through the labyrinth</h2>
  <p class="intro">Five stages. Every score lists the counts behind it, so you can check how it was measured. The screenshots are Ariadne's own review UI with made-up apps; the last figure charts our own redesign.</p>
  <ol class="stages">
   <li class="stage" id="map" data-reveal>
    <div>
     <h3>Map<small>Crawl every role and viewport</small></h3>
     <p>Playwright drives a real browser through your running app: signed out, or as a test user for each role, at desktop, tablet, phone or any size. Each screen state is stored with every control's role, name, selector and box on the page, and every action that leads from one state to the next.</p>
     <p>The crawl blocks writes unless your config allows them. By default it doesn't press controls named like delete, pay or publish; it marks them instead. You set how many screens it visits and for how long.</p>
     ${cmd('npx ariadne crawl --config my-app.json \\\n  --viewports desktop,tablet,mobile')}
     <a class="more" href="${b}docs/graph-schema/">The graph schema</a>
    </div>
    <figure class="shot">${img('map-state', 1200, 833, 'A state page in the Ariadne UI: a verdict line, 12 controls with 11 above the fold and 3 risky controls never pressed, the screenshot with the controls marked, and a findings list.')}<figcaption>One screen state: 12 controls, 11 above the fold, and 3 risky controls the crawl never pressed, marked on the screenshot.</figcaption></figure>
   </li>
   <li class="stage" id="measure" data-reveal>
    <div>
     <h3>Measure<small>Score every screen and flow</small></h3>
     <p>For each screen: controls in total and above the fold, words, sections, form fields (required and optional), depth from the start, dialogs and links out. These add up to a 0 to 100 complexity score, with the weights in config. Run <code>ariadne contrast</code> first to add contrast in light and dark.</p>
     <p>For each flow, such as "sign up and publish a first post": steps, clicks, typing, screens, branches, dead ends and, from <code>ariadne measure</code>, a predicted time.</p>
     ${cmd('npx ariadne digest --config my-app.json runs/<snapshot-id>')}
     <a class="more" href="${b}docs/measures/">Every measure, defined</a>
    </div>
    <figure class="shot">${img('measure-states', 1200, 890, 'The states page of a crawl: a verdict naming the busiest screen with 14 controls above the fold, and cards of the five busiest screens with their control, action and link counts.')}<figcaption>The five busiest screens of a crawl, ranked by controls above the fold.</figcaption></figure>
   </li>
   <li class="stage" id="chart" data-reveal>
    <div>
     <h3>Chart<small>See the whole app as one graph</small></h3>
     <p>Screens are nodes, coloured by complexity and sized by control count. Actions are edges. Filter for "controls &gt; 100", "flows &gt; 10 steps" or dead ends, search, and open any screen to see its screenshot, controls and measures.</p>
     <p>The chart is a static site: it opens from a file and publishes anywhere.</p>
     ${cmd('npx ariadne chart runs/<snapshot-id> --out chart/')}
     <a class="more" href="${b}docs/chart/">How the chart works</a>
    </div>
    <figure class="shot">${img('chart-graph', 1200, 1167, 'The app graph of a fixture app: a verdict that there are no dead ends and / is the hub, chips for the hub and the most reached page, a list of 20 states, the graph drawing and a legend.')}<figcaption>A fixture app as a graph: 20 states, 74 edges, and a one-line verdict. No dead ends; <code>/</code> is the hub.</figcaption></figure>
   </li>
   <li class="stage" id="guide" data-reveal>
    <div>
     <h3>Guide<small>Answer "how do I…" with a route</small></h3>
     <p>Ask for a goal and get the shortest route from the current screen. Every step carries the control's selector, label, Playwright locator and placement.</p>
     <p>Add a small script to your app and it highlights the next control on the live page and moves on as the person acts. An MCP server gives agents the same answer. The guide never presses anything; risky last steps are left to the person.</p>
     ${cmd('npx ariadne guide route --config my-app.json \\\n  runs/<snapshot-id> --goal "open the revenue report"')}
     <a class="more" href="${b}docs/guide/">The guide and its MCP server</a>
    </div>
    <figure class="shot">${img('guide-flow', 1200, 917, 'A flow page: "Open the quarterly revenue breakdown", with two predicted times, steps, clicks and typing counts, and a table of each step: the screen, the link to click and its predicted time.')}<figcaption>A flow resolved to its route: each step's screen, the control to press and its predicted time.</figcaption></figure>
   </li>
   <li class="stage" id="diff" data-reveal>
    <div>
     <h3>Diff<small>Know what each release changed</small></h3>
     <p>Re-crawl after a release and compare with the last snapshot of the same target, role and viewport. The report names the screens and routes added or removed, the screens that got more or less complex, the flows that got longer or shorter, and new risky controls and dead ends. Flow changes need flows you declared; contrast changes need <code>ariadne contrast</code> on both crawls.</p>
     <p>It writes <code>diff.json</code> and a markdown report for the release ticket.</p>
     ${cmd('npx ariadne diff --config my-app.json \\\n  --previous runs/<new-snapshot-id>')}
     <a class="more" href="${b}docs/diff/">The release diff</a>
    </div>
    <figure class="shot">${img('diff-passes', 1200, 828, 'Four bar charts, pass 0 to pass 3 at three viewports: heavy page states fall from 20 to 1, pages wider than the screen from 66 to 0 on phone, axe target-size issues from 191 to 4 on phone, and the mean score from 21.1 to 19.2.')}<figcaption>The same crawl after each redesign pass of Ariadne's own UI. Lower is better in all four.</figcaption></figure>
   </li>
  </ol>
  <div class="parity" data-reveal>
   <div>
    <h3>Redesigning? Check nothing was lost</h3>
    <p>For Next.js App Router apps, <code>ariadne parity</code> reads the source, gives each feature a permanent id, and finds each one again on the new branch. A feature must be where it was, be found somewhere else, or be signed off by a person; anything else fails. In our own redesign it listed 28 features as gone, all removed on purpose.</p>
   </div>
   <a class="btn btn-line" href="${b}docs/parity/">How parity works</a>
  </div>
 </div>
</section>

<section class="band" id="quickstart" aria-labelledby="qs-title">
 <div class="wrap">
  <p class="eyebrow">Quickstart</p>
  <h2 id="qs-title">From clone to chart</h2>
  <div class="qs">
   <div>
    <p class="needs">You need Node 24 or newer and Git. CI runs on Linux; macOS should work but is not tested there. The demo brings its own sample app.</p>
    <ol>
     <li>Clone the repository and install it, with Playwright's Chromium.</li>
     <li>Run the demo. It crawls a sample app on your machine and prints the path of its chart.</li>
     <li>For your own app, save three keys as <code>my-app.json</code>:
      <pre class="cmd" tabindex="0"><code class="language-json">${hl(config, 'json')}</code></pre></li>
     <li>Crawl, score and chart. <code>crawl</code> prints the snapshot and set ids the next commands take.</li>
     <li>Run <code>measure</code>, then open the review UI for counts, flows and findings. The 0-100 scores are in <code>digest.md</code> and the chart.</li>
    </ol>
    <p>Signed-in crawls, pinned preview deployments and long resumable crawls are in the <a href="${b}docs/">docs</a>.</p>
   </div>
   <pre tabindex="0" aria-label="Quickstart commands"><code class="language-sh">${hl(quick, 'sh')}</code></pre>
  </div>
 </div>
</section>

<section class="band" id="story" aria-labelledby="story-title">
 <div class="wrap teaser" data-reveal>
  <div>
   <p class="eyebrow">Dogfood</p>
   <h2 id="story-title">It judged its own UI, then rebuilt it</h2>
   <p>We pointed Ariadne at its own review UI. Each pass it measured the problems, drew three designs, had a simulated panel pick one, rebuilt the UI with tests, measured again with the same crawl, and listed every feature that went missing. Three passes, before and after:</p>
   <div class="tiles">
    <div class="tile"><p class="lab">Heavy page states, desktop</p><div class="num">20<span class="arrow">→</span><span data-roll-from="20">1</span></div><p class="note">dialogs left out</p></div>
    <div class="tile"><p class="lab">Phone pages wider than the screen</p><div class="num">66<span class="arrow">→</span><span data-roll-from="66">0</span></div><p class="note">0 at 720 and 200 % zoom too</p></div>
    <div class="tile"><p class="lab">Small targets on phone</p><div class="num">528<span class="arrow">→</span><span data-roll-from="528">0</span></div><p class="note">major target-size findings</p></div>
    <div class="tile"><p class="lab">Features lost by accident</p><div class="num"><span data-check></span>0</div><p class="note">28 removed on purpose</p></div>
   </div>
   <p>The worst screens changed a lot. The average screen did not get simpler: 21.1 to 19.2 over all desktop pages crawled, but 17.6 to 18.7 on the 61 pages present in every pass.</p>
   <p><span class="sim">Simulated panel</span> The judges were thirty invented personas, role-played by a model: directional, not user research.</p>
   <p class="cta"><a class="btn btn-solid" href="${b}story/">Read the story ${ICON.arrow}</a> <a class="btn btn-line" href="${b}cases/">${caseCount > 1 ? `All ${caseCount} case studies` : 'Case studies'}</a></p>
  </div>
  <figure class="shot">${img('story-home-pair', 1772, 596, 'Desktop 1440: before, the home page with stacked tables of crawl sets; after, the Needs attention inbox with a verdict line.')}<figcaption>Pass 1 at 1440 px: before, the home page as stacked tables of crawl sets; after, the "Needs attention" inbox.</figcaption></figure>
 </div>
</section>

<section class="band" aria-labelledby="links-title">
 <div class="wrap">
  <p class="eyebrow">Get it</p>
  <h2 id="links-title" class="vh">Links</h2>
  <div class="links" data-reveal>
   <a href="${SITE.repo}"><strong>${ICON.github} GitHub</strong><span>The source, issues and pull requests. MIT licence.</span></a>
   <a href="${b}docs/"><strong>Docs</strong><span>Crawling, measures, flows, the chart, the guide, the diff, and every decision.</span></a>
   <a href="${SITE.release}"><strong>Release ${SITE.version}</strong><span>Release notes and what changed.</span></a>
  </div>
 </div>
</section>`;
}
