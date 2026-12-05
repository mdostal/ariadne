// Shared Q1 format and privacy rules. No rule engine, file IO, browser or writer dependencies.
export const FINDINGS_SCHEMA = 1;
export const FINDINGS_KIND = 'ariadne-quality-findings';
export const FINDINGS_FILE = 'findings.json';

/** C12: no controls, format characters or line/paragraph separators in evidence. */
export const FORBIDDEN_CHAR = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
export const FORBIDDEN_CHAR_GLOBAL = new RegExp(FORBIDDEN_CHAR.source, 'gu');
export const EVIDENCE_MAX = 300;

/** A question mark followed by a parameter name and equals sign, rather than prose. */
export const QUERY_PATTERN = /\?[^\s?=&#]+=/;
export const EMAIL_PATTERN = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/i;
/** Cookie headers and session names; a "Cookie settings" button remains ordinary text. */
export const COOKIE_PATTERN = /set-cookie|\bcookie\s*[:=]|__session|__clerk/i;

/** Name the kind of private data, never the private text. */
export function secretIn(text: string, address: string | null): string | null {
  if (address !== null && text.toLowerCase().includes(address.toLowerCase())) return 'the sign-in address';
  if (EMAIL_PATTERN.test(text)) return 'an email-shaped string';
  if (QUERY_PATTERN.test(text)) return 'query text';
  if (COOKIE_PATTERN.test(text)) return 'a cookie name';
  return null;
}
