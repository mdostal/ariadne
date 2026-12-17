// The verdict block (pass 2, option C "Verdict first"): one sentence from ui/lib/verdicts.ts, its facts
// line, and the view's next actions. The sentence is a fixed template over the page's own numbers, so
// the same data always reads the same; names are set in bold and routes in mono from the template's
// parts, never by parsing text. Crawled text (routes, titles, flow names) is a React text node only.
import type { ReactNode } from "react";
import type { Verdict as VerdictData } from "@/lib/verdicts";

export function Verdict({ v, label = "Verdict", actions, extra }: {
  v: VerdictData;
  label?: string;
  /** The view's next actions (buttons and links), after the facts line. */
  actions?: ReactNode;
  /** Anything else the facts line holds (an explainer, a legend). */
  extra?: ReactNode;
}) {
  return (
    <section className="view-verdict" data-tone={v.tone} aria-label={label} data-verdict>
      <p className="verdict-sentence" data-verdict-sentence>
        {v.parts.map((p, i) =>
          p.strong ? <strong key={i}>{p.text}</strong> : p.mono ? <span key={i} className="mono">{p.text}</span> : <span key={i}>{p.text}</span>,
        )}
      </p>
      {(v.facts.length > 0 || extra) && (
        <ul className="verdict-facts" aria-label="Facts" data-verdict-facts>
          {v.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
          {extra && <li className="verdict-extra">{extra}</li>}
        </ul>
      )}
      {actions && <div className="verdict-actions">{actions}</div>}
    </section>
  );
}
