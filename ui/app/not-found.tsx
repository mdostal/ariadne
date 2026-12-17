// The 404 page (rule (g)): one sentence and a link back to the inbox (pass 1).
export default function NotFound() {
  return (
    <>
      <h1 id="page-title">Not found</h1>
      <p>Nothing here: no page, job or snapshot with this id.</p>
      <p className="next-step">
        <a href="/">Back to inbox</a>
      </p>
    </>
  );
}
