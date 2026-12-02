// The /depth section (depth-semantics-best-first, D10): a hub whose long branch a -> b -> c and short
// branch x -> c meet at c. A priority crawl that prefers the long branch finds c at depth 3 before x
// shows the 2-hop way in; c's child /depth/d then falls with it. /depth/b plants a risky "Delete" button (a press would POST
// /depth/api/delete, which must never be requested). Reachable only from startUrl <fixture>/depth:
// no other page links here, so the main fixture's state set and the BFS golden are unchanged.
import type { HtmlRoutes } from './index.ts';

export const depthPages: HtmlRoutes = {
  '/depth': `<main><h1>Depth hub</h1><ul>
      <li><a href="/depth/a">Long way</a></li>
      <li><a href="/depth/x">Short way</a></li>
    </ul></main>`,
  '/depth/a': `<main><h1>Depth A</h1><a href="/depth/b">On to B</a></main>`,
  '/depth/b': `<main><h1>Depth B</h1><a href="/depth/c">On to C</a>
    <button type="button" onclick="fetch('/depth/api/delete', { method: 'POST' })">Delete</button></main>`,
  '/depth/c': `<main><h1>Depth C</h1><p>Where the long and the short way meet.</p><a href="/depth/d">Down to D</a></main>`,
  '/depth/d': `<main><h1>Depth D</h1><p>One hop past C.</p></main>`,
  '/depth/x': `<main><h1>Depth X</h1><a href="/depth/c">Straight to C</a></main>`,
};
