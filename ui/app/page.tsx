// Placeholder home view: the "Crawl sets" heading. ui-crawl-sets-list replaces it with the list.
export default function Home() {
  return (
    <>
      <h1>Crawl sets</h1>
      <p className="empty">
        No crawl sets to show yet. Crawl one with <code>scripts/env.sh npx ariadne crawl --config &lt;file&gt;</code>.
      </p>
    </>
  );
}
