// A "?" beside a heading or a tile (pass 1 graft 2): a native disclosure, so it opens with Enter or
// Space and needs no script. The text is one of lib/explain.ts's quotes from the docs, with its source.
import type { Explainer } from "@/lib/explain";

export function Explain({ e }: { e: Explainer }) {
  return (
    <details className="explain" data-explain>
      <summary aria-label={`What is ${e.term}?`}>?</summary>
      <p className="explain-text">
        {e.text}
        <span className="explain-source">From {e.source}</span>
      </p>
    </details>
  );
}
