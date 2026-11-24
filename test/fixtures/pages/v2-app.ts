// The v2 app: a hub with every landmark, a nav with feature subtrees, lists, tables, a grid, a
// "Create campaign" dialog, a 3-step wizard ending on a risky Publish, and a required-field form.
// No v1 page links here. Control names are chosen against DEFAULTS.safety (src/config.ts):
// "New campaign" opens the dialog and is pressed; "Create", "Save settings", "Search", "Add
// question" and "Save * all" (form submits) and "Publish" (destructive, and a submit of an inline
// form so the flow suggester's wizard and form-submit rules both find it) are mapped and never
// pressed. "Refresh list" is pressed and its POST /v2/api/mutate is aborted by blockMutatingRequests.
import type { HtmlRoutes } from './index.ts';

const mainNav = `<nav aria-label="Main"><ul>
      <li><a href="/v2/campaigns">Campaigns</a><ul><li><a href="/v2/campaigns/1">Spring sale</a></li><li><a href="/v2/campaigns/new/step-1">Campaign wizard</a></li></ul></li>
      <li><a href="/v2/audience">Audience</a><ul><li><a href="/v2/audience/segments">Segments</a></li></ul></li>
      <li><a href="/v2/settings">Settings</a><ul><li><a href="/v2/settings#profile">Profile</a></li></ul></li>
      <li><a href="/v2/help">Help</a><ul><li><a href="/v2/help#faq">FAQ</a></li></ul></li>
    </ul></nav>`;

const header = `<header><a href="/v2/">Fixture v2</a></header>`;

const campaigns = [
  { n: 1, name: 'Spring sale', sent: 1200, opened: 480 },
  { n: 2, name: 'Summer launch', sent: 900, opened: 310 },
  { n: 3, name: 'Autumn digest', sent: 650, opened: 290 },
];

const stepNames = ['Details', 'Audience', 'Review'];

function wizardStep(n: number): string {
  const progress = stepNames
    .map((s, i) => (i + 1 === n ? `<li aria-current="step">${s}</li>` : `<li>${s}</li>`))
    .join('');
  const back = n > 1 ? `<a href="/v2/campaigns/new/step-${n - 1}">Back</a>` : '';
  const next = n < 3 ? `<a href="/v2/campaigns/new/step-${n + 1}">Next</a>` : '';
  const body = [
    `<label>Campaign name <input name="campaign-name"></label>`,
    `<p>Choose who receives this campaign.</p><ul><li>All subscribers</li><li>Active in the last 30 days</li></ul>`,
    `<p>Review the campaign, then publish it.</p>`,
  ][n - 1];
  // An unnamed inline form: no landmark, and Publish stays where it was.
  const publish = n === 3 ? `<form method="post" action="/v2/api/publish" style="display:inline"><button type="submit">Publish</button></form>` : '';
  return `${header}<main><h1>New campaign</h1>
    <p class="step-label">Step ${n} of 3</p>
    <ol aria-label="Progress">${progress}</ol>
    <h2>${stepNames[n - 1]}</h2>${body}
    <div class="wizard-actions">${back} ${next} ${publish}</div>
    <a href="/v2/campaigns">Exit wizard</a></main>`;
}

export const v2App: HtmlRoutes = {
  // The hub: banner, nav 'Main' with feature subtrees, a search landmark, main with a 'Highlights'
  // region, aside 'Tips' and a footer. It links the dead end, the legacy area, the robots links page
  // and the v1 /tall page (taller than 16,383 px).
  '/v2/': `${header}${mainNav}
    <form role="search" aria-label="Site search" action="/v2/search" method="get"><label>Search <input type="search" name="q"></label><button type="submit">Search</button></form>
    <main><h1>Fixture v2 hub</h1>
      <section aria-label="Highlights"><h2>Highlights</h2><ul><li>3 campaigns this quarter</li><li>2 audience segments</li><li>1 draft waiting</li></ul></section>
      <h2>More places</h2>
      <ul><li><a href="/v2/dead-end">Dead end</a></li><li><a href="/v2/legacy">Legacy area</a></li><li><a href="/v2/robots-links">Crawler policy links</a></li><li><a href="/tall">Tall page</a></li></ul>
    </main>
    <aside aria-label="Tips"><h2>Tips</h2><p>Campaigns sent on Tuesday mornings are opened most.</p></aside>
    <footer><p>Fixture v2. Test pages only.</p></footer>`,

  '/v2/campaigns': `${header}${mainNav}<main><h1>Campaigns</h1>
    <ul aria-label="Campaign list">${campaigns.map((c) => `<li><a href="/v2/campaigns/${c.n}">${c.name}</a></li>`).join('')}</ul>
    <table><caption>Campaign stats</caption>
      <thead><tr><th scope="col">Campaign</th><th scope="col">Sent</th><th scope="col">Opened</th></tr></thead>
      <tbody>${campaigns.map((c) => `<tr><th scope="row"><a href="/v2/campaigns/${c.n}">${c.name}</a></th><td>${c.sent}</td><td>${c.opened}</td></tr>`).join('')}</tbody>
    </table>
    <button type="button" onclick="document.getElementById('create-dlg').showModal()">New campaign</button>
    <dialog id="create-dlg" aria-label="Create campaign">
      <form method="post" action="/v2/campaigns/create"><label>Campaign name <input name="name" required></label><button type="submit">Create</button></form>
      <button type="button" onclick="this.closest('dialog').close()">Close</button>
    </dialog></main>`,

  ...Object.fromEntries(
    campaigns.map((c) => [
      `/v2/campaigns/${c.n}`,
      `${header}${mainNav}<main><h1>Campaign: ${c.name}</h1>
    <dl><dt>Sent</dt><dd>${c.sent}</dd><dt>Opened</dt><dd>${c.opened}</dd></dl>
    <a href="/v2/campaigns">Back to campaigns</a></main>`,
    ]),
  ),

  '/v2/campaigns/new/step-1': wizardStep(1),
  '/v2/campaigns/new/step-2': wizardStep(2),
  '/v2/campaigns/new/step-3': wizardStep(3),

  '/v2/audience': `${header}${mainNav}<main><h1>Audience</h1>
    <table><caption>People</caption>
      <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Joined</th></tr></thead>
      <tbody><tr><td>Ada</td><td>ada@example.test</td><td>2026-01-04</td></tr><tr><td>Grace</td><td>grace@example.test</td><td>2026-03-19</td></tr><tr><td>Linus</td><td>linus@example.test</td><td>2026-06-30</td></tr></tbody>
    </table>
    <h2>Tags</h2><ul><li>newsletter</li><li>beta</li><li>vip</li></ul>
    <button type="button" onclick="fetch('/v2/api/mutate',{method:'POST'})">Refresh list</button>
    <a href="/v2/audience/segments">View segments</a></main>`,

  '/v2/audience/segments': `${header}${mainNav}<main><h1>Segments</h1>
    <div role="grid" aria-label="Segments" aria-rowcount="3">
      <div role="row"><span role="columnheader">Segment</span> <span role="columnheader">Size</span></div>
      <div role="row"><span role="gridcell"><a href="/v2/audience#segment-active">Active</a></span> <span role="gridcell">120</span></div>
      <div role="row"><span role="gridcell"><a href="/v2/audience#segment-dormant">Dormant</a></span> <span role="gridcell">45</span></div>
    </div></main>`,

  // The required-field form: one input with required, one with aria-required="true", one optional.
  '/v2/settings': `${header}${mainNav}<main id="profile"><h1>Settings</h1>
    <form method="post" action="/v2/settings/save" aria-label="Profile">
      <label>Display name <input name="name" aria-required="true"></label>
      <label>Email <input type="email" name="email" required></label>
      <label>Bio <textarea name="bio"></textarea></label>
      <button type="submit">Save settings</button>
    </form></main>`,

  // The question form (flow-suggester): "Add question" (a creation verb and a submit) and "Save * all",
  // whose '*' a suggestion must never turn into a wildcard (SEC MOD-9). Both are form submits: mapped,
  // never pressed, so neither POST is ever sent.
  '/v2/help': `${header}${mainNav}<main><h1>Help</h1>
    <h2 id="faq">FAQ</h2>
    <dl><dt>How do I start a campaign?</dt><dd>Open the campaign wizard from the Campaigns menu.</dd><dt>Who sees a draft?</dt><dd>Only your team.</dd></dl>
    <form method="post" action="/v2/help/questions"><label>Question <input name="question"></label> <button type="submit">Add question</button> <button type="submit" formaction="/v2/help/save-all">Save * all</button></form></main>`,
};
