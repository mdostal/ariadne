// CSV export of the table a person sees (pass 2 graft 4: export from data already loaded, client side,
// no new server route). Pure and client-safe; components/ExportBar.tsx reads the rendered table's cells
// into a matrix and hands it here.
//
// RFC 4180 quoting: a field with a comma, a quote, a CR or an LF is quoted, and quotes are doubled.
// Rows end in CRLF. Crawled text reaches these cells (routes, titles, flow names), and a spreadsheet
// runs a cell that starts with =, +, -, @, a tab or a CR as a formula, so such a field gets a leading
// apostrophe (OWASP's CSV injection advice). A number the page wrote ("-3", "-0.5") is left alone.

const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** One field, neutralised and quoted as needed. */
export function csvField(value: string): string {
  const v = FORMULA_START.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The CSV text of `rows` (the first row is the header). */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/** Whitespace as a person reads it: runs collapsed to one space, ends trimmed. */
export const cellText = (raw: string): string => raw.replace(/\s+/g, " ").trim();

/** A file name from page words: lower case, [a-z0-9-] only, at most 80 characters, ".csv" added. */
export function csvName(...words: string[]): string {
  const base = words
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${base || "table"}.csv`;
}
