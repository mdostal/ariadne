// The models a provider key can see (story calibration-run). Started ONLY by judge-session.ts --list-models, as its
// keyed child: the key is in this process's environment (GEMINI_API_KEY or ANTHROPIC_API_KEY) and nowhere else.
//
//   node scripts/ui-quality/list-models.mjs google|anthropic
//
// One GET of the provider's model list (no tokens are billed for it). Prints one JSON object on stdout:
// { "models": [ { name, version, display_name, input_token_limit, output_token_limit, methods, thinking } ] },
// built field by field from an allowlist, so no header, URL or key reaches the output. An HTTP error prints
// { "models": null, "error": "<provider> HTTP <status> (<error type>)" } and exits 1.
const provider = process.argv[2];
const str = (v) => (typeof v === 'string' && /^[\x20-\x7e]{0,200}$/.test(v) ? v : null);
const num = (v) => (Number.isSafeInteger(v) ? v : null);

async function main() {
  let url;
  let headers;
  if (provider === 'google') {
    url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000';
    headers = { 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' };
  } else if (provider === 'anthropic') {
    url = 'https://api.anthropic.com/v1/models?limit=1000';
    headers = { 'x-api-key': process.env.ANTHROPIC_API_KEY ?? '', 'anthropic-version': '2023-06-01' };
  } else {
    process.stdout.write(`${JSON.stringify({ models: null, error: 'unknown provider' })}\n`);
    return 2;
  }
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  let j = null;
  try {
    j = await r.json();
  } catch {
    j = null;
  }
  if (!r.ok) {
    const type = str(j?.error?.type) ?? str(j?.error?.status) ?? 'no type';
    process.stdout.write(`${JSON.stringify({ models: null, error: `${provider} HTTP ${r.status} (${type})` })}\n`);
    return 1;
  }
  const list = provider === 'google' ? (Array.isArray(j?.models) ? j.models : []) : (Array.isArray(j?.data) ? j.data : []);
  const models = list.map((m) => (provider === 'google'
    ? {
      name: str(m.name), version: str(m.version), display_name: str(m.displayName), input_token_limit: num(m.inputTokenLimit),
      output_token_limit: num(m.outputTokenLimit), methods: Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods.map(str).filter(Boolean) : [],
      thinking: typeof m.thinking === 'boolean' ? m.thinking : null,
    }
    : {
      name: str(m.id), version: str(m.id), display_name: str(m.display_name), input_token_limit: num(m.max_input_tokens),
      output_token_limit: num(m.max_tokens), methods: [],
      thinking: m.capabilities?.thinking?.types
        ? { disabled: m.capabilities.thinking.types.disabled?.supported ?? null, between_tools: m.capabilities.thinking.types.between_tools?.supported ?? null }
        : null,
    }));
  process.stdout.write(`${JSON.stringify({ models })}\n`);
  return 0;
}

main().then((code) => process.exit(code), () => {
  process.stdout.write(`${JSON.stringify({ models: null, error: `${provider} request failed` })}\n`);
  process.exit(1);
});
