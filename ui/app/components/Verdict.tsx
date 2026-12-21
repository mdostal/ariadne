// The verdict block (pass 2, option C "Verdict first"): one sentence from ui/lib/verdicts.ts, its facts
// line, and the view's next actions. The sentence is a fixed template over the page's own numbers, so
// the same data always reads the same; names are set in bold and routes in mono from the template's
// parts, never by parsing text. Crawled text (routes, titles, flow names) is a React text node only.
//
// A route-list part (fix-round-2-judged; part.list) keeps its words in the sentence, capped to one line
// at desktop, 1101 px and wider (globals.css .verdict-list: an ellipsis, the whole words in its title). When the cap may hide
// something (more than three routes, or long words), the facts line adds a disclosure that lists every route,
// so nothing is lost.
import type { ReactNode } from "react";
import type { Part, Verdict as VerdictData } from "@/lib/verdicts";

/** Words longer than this may not fit the capped line at 1440 px (40rem at the sentence's size). */
const LIST_WORDS_FIT = 48;

const hidesSome = (p: Part): boolean => !!p.list && (p.list.routes.length > 3 || p.text.length > LIST_WORDS_FIT);

export function Verdict({ v, label = "Verdict", actions, extra }: {
  v: VerdictData;
  label?: string;
  /** The view's next actions (buttons and links), after the facts line. */
  actions?: ReactNode;
  /** Anything else the facts line holds (an explainer, a legend). */
  extra?: ReactNode;
}) {
  const lists = v.parts.filter(hidesSome);
  return (
    <section className="view-verdict" data-tone={v.tone} aria-label={label} data-verdict>
      <p className="verdict-sentence" data-verdict-sentence>
        {v.parts.map((p, i) =>
          p.strong ? <strong key={i}>{p.text}</strong>
            : p.mono ? <span key={i} className="mono">{p.text}</span>
              : p.list ? <span key={i} className="verdict-list" title={p.text} data-verdict-list>{p.text}</span>
                : <span key={i}>{p.text}</span>,
        )}
      </p>
      {(v.facts.length > 0 || extra || lists.length > 0) && (
        <ul className="verdict-facts" aria-label="Facts" data-verdict-facts>
          {v.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
          {lists.map((p) => (
            <li key={p.list!.name} className="verdict-routes-item">
              <details className="verdict-routes" data-verdict-routes>
                <summary>
                  {p.list!.name}: all {p.list!.routes.length.toLocaleString("en-US")}
                </summary>
                <ul className="route-list mono">
                  {p.list!.routes.map((r, k) => (
                    <li key={k}>{r}</li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
          {extra && <li className="verdict-extra">{extra}</li>}
        </ul>
      )}
      {actions && <div className="verdict-actions">{actions}</div>}
    </section>
  );
}
