// Small display helpers shared by the crawl sets views (ui-crawl-sets-list). No reads, no state.

/**
 * An ISO 8601 time as "YYYY-MM-DD HH:MM UTC" (UTC, so a server render never depends on the machine's
 * time zone). A value that is not a time is shown as given; a non-string as an empty string.
 */
export function formatTime(iso: unknown): string {
  if (typeof iso !== "string") return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** A crawled or file-read value as display text: strings as they are, anything else as "". */
export function text(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** "1 state" / "3 states". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
