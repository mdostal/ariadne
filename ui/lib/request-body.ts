// The UI write routes' request body reader (ui-priorities-editor, ui-suggestions-panel): one shared helper,
// so every route caps and decodes the same way. Pure: web APIs only (Request, TextDecoder), no node import.
//
// The cap bounds what a route parses and guarantees a 413 before any CLI spawn. It does not limit what the
// server reads: Next 16 buffers the whole body for the proxy (up to its 10 MiB default) before the route
// runs (triage t-043 tracks proxyClientMaxBodySize).

export const TOO_LARGE = Symbol("too large");

/**
 * The JSON body, with a cap of `max` bytes on what the route parses: a Content-Length over `max` (or one
 * that is not a plain number) is TOO_LARGE without reading the route's stream, and the stream is consumed
 * only up to `max` bytes and cancelled past it (a chunked body has no length). undefined for text that is
 * not UTF-8 JSON (a lone surrogate escape still parses; each route's field rules refuse it).
 */
export async function readCappedJson(req: Request, max: number): Promise<unknown> {
  const length = req.headers.get("content-length");
  if (length !== null && (!/^\d{1,12}$/.test(length.trim()) || Number(length) > max)) return TOO_LARGE;
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        return TOO_LARGE;
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}
