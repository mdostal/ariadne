// The Q1 format and the privacy rules the writers and the viewer's reader share. No imports: no rule
// engine, file IO, browser or writer dependencies.
export const FINDINGS_SCHEMA = 1;
export const FINDINGS_KIND = 'ariadne-quality-findings';
export const FINDINGS_FILE = 'findings.json';

/** C12: no controls, format characters or line/paragraph separators in evidence. */
export const FORBIDDEN_CHAR = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
export const FORBIDDEN_CHAR_GLOBAL = new RegExp(FORBIDDEN_CHAR.source, 'gu');
export const EVIDENCE_MAX = 300;

/** A question mark followed by a parameter name and equals sign, rather than prose. */
export const QUERY_PATTERN = /\?[^\s?=&#]+=/;
/**
 * An @ in every form a page, a URL or a tool's text may carry it: plain, percent-encoded once (%40) or twice (%2540),
 * as an HTML entity (&#64;, &#x40;, &commat;, with any leading zeros and in any letter case) or fullwidth (U+FF20).
 * A regular-expression source, for EMAIL_PATTERN and addressPattern.
 */
export const AT_SIGN = '(?:@|%40|%2540|&#0*64;|&#x0*40;|&commat;|\uFF20)';
export const EMAIL_PATTERN = new RegExp(`[^\\s@"'<>()]+${AT_SIGN}[^\\s@"'<>()]+\\.[a-z]{2,}`, 'i');
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The sign-in address in any letter case, with its @ in any form of AT_SIGN. */
export function addressPattern(address: string, flags = 'i'): RegExp {
  return new RegExp(address.split('@').map(reEscape).join(AT_SIGN), flags);
}
/** Cookie headers and session names; a "Cookie settings" button remains ordinary text. */
export const COOKIE_PATTERN = /set-cookie|\bcookie\s*[:=]|__session|__clerk/i;

/** Name the kind of private data, never the private text. */
export function secretIn(text: string, address: string | null): string | null {
  if (address !== null && (text.toLowerCase().includes(address.toLowerCase()) || addressPattern(address).test(text))) return 'the sign-in address';
  if (EMAIL_PATTERN.test(text)) return 'an email-shaped string';
  if (QUERY_PATTERN.test(text)) return 'query text';
  if (COOKIE_PATTERN.test(text)) return 'a cookie name';
  return null;
}

/** The credential tokens a judge session also refuses (judged.json and triage.json, story triage-and-judge). */
const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i, 'a bearer credential'],
  [/\bAuthorization\s*:\s*\S+/i, 'an authorization header'],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/i, 'an Anthropic API key'],
  [/\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/, 'an API key'],
  [/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/, 'an API key'],
  [/\bAIza[0-9A-Za-z_-]{20,}/, 'a Google API key'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/, 'a GitHub token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a JWT credential'],
  [/\b(?:password|passwd|api_key|access_token|refresh_token|client_secret)\s*[:=]\s*[^\s"',}]+/i, 'a credential value'],
];

/** The kind of credential in `text`, or null. Names the kind only, never the value. */
export function credentialIn(text: string): string | null {
  return CREDENTIAL_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}
