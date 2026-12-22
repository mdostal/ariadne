// Decides which controls are mapped but never pressed. Conservative by design: when in doubt, block.
import type { RawControl, RiskKind } from './model.ts';
import type { SafetyConfig } from './config.ts';

export interface Risk {
  kind: RiskKind;
  reason: string;
}

export interface SafetyRules {
  classify(c: RawControl): Risk | null;
  isAllowedUrl(url: string): boolean;
}

function compile(patterns: string[]): RegExp[] {
  return patterns.map((p) => new RegExp(p, 'i'));
}

function firstMatch(res: RegExp[], text: string): RegExp | undefined {
  return res.find((r) => r.test(text));
}

function leadingWords(text: string, n: number): string {
  return text.trim().split(/\s+/).slice(0, n).join(' ');
}

function pathOf(href: string): string {
  try {
    const u = new URL(href);
    return decodeURIComponent(u.pathname + u.search).replace(/[/_-]+/g, ' ');
  } catch {
    return href;
  }
}

export function makeSafety(cfg: SafetyConfig, startUrl: string): SafetyRules {
  const origins = new Set([new URL(startUrl).origin, ...cfg.allowedOrigins.map((o) => new URL(o).origin)]);
  const destructive = compile(cfg.destructivePatterns);
  const action = compile(cfg.actionPatterns);
  const outbound = compile(cfg.outboundPatterns);
  const session = compile(cfg.sessionPatterns);
  const allow = compile(cfg.allowPatterns);
  const linkAllow = compile(cfg.linkAllowPatterns ?? []);

  function isAllowedUrl(url: string): boolean {
    try {
      const u = new URL(url);
      return (u.protocol === 'http:' || u.protocol === 'https:') && origins.has(u.origin);
    } catch {
      return false;
    }
  }

  function classify(c: RawControl): Risk | null {
    const label = `${c.name} ${c.testId ?? ''}`.trim();
    if (allow.length && firstMatch(allow, label)) return null;

    let m = firstMatch(session, label);
    if (m) return { kind: 'session', reason: `name matches session pattern /${m.source}/` };

    if (c.download) return { kind: 'download', reason: 'link has a download attribute' };

    const isLink = c.role === 'link' || c.tag === 'a';
    if (c.href) {
      let u: URL | null = null;
      try {
        u = new URL(c.href);
      } catch {
        /* fall through */
      }
      if (u && u.protocol === 'javascript:') {
        // A javascript: link is a button in disguise: judge it like one below.
      } else if (!u || !isAllowedUrl(c.href)) {
        return { kind: 'outbound', reason: `link leaves the app (${u ? u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : u.protocol : 'unparseable href'})` };
      }
    }

    m = firstMatch(outbound, label);
    if (m) return { kind: 'outbound', reason: `name matches outbound pattern /${m.source}/` };

    const navigatesSafely = isLink && c.href !== null && !c.href.startsWith('javascript:');
    // A same-origin GET link is judged by its leading words and its path ("Delete account" or
    // /settings/delete), not by every word of a long teaser ("Read the case study: ... publish ...").
    const destructiveText = navigatesSafely ? `${leadingWords(c.name, 3)} ${c.testId ?? ''} ${pathOf(c.href!)}` : label;
    if (navigatesSafely && linkAllow.length && firstMatch(linkAllow, label)) {
      // linkAllowPatterns: the name is allowed on a link that only navigates; its path is still judged.
      m = firstMatch(destructive, `${c.testId ?? ''} ${pathOf(c.href!)}`);
      if (m) return { kind: 'destructive', reason: `link path matches destructive pattern /${m.source}/ (linkAllowPatterns allows the name only)` };
    } else {
      m = firstMatch(destructive, destructiveText);
      if (m) return { kind: 'destructive', reason: `name matches destructive pattern /${m.source}/` };
    }

    if (cfg.blockFormSubmit && c.isSubmit) return { kind: 'form-submit', reason: 'submit control inside a form' };

    if (!navigatesSafely) {
      m = firstMatch(action, label);
      if (m) return { kind: 'destructive', reason: `button name matches action pattern /${m.source}/` };
    }
    return null;
  }

  return { classify, isAllowedUrl };
}
