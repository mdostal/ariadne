import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSafety } from '../src/safety.ts';
import { DEFAULTS } from '../src/config.ts';
import { rawControl } from './helpers.ts';

const safety = makeSafety(DEFAULTS.safety, 'https://flayr.social/');

test('destructive and outbound controls are flagged; ordinary navigation is not', () => {
  const cases: [Parameters<typeof safety.classify>[0], string | null][] = [
    [rawControl({ name: 'Publish' }), 'destructive'],
    [rawControl({ name: 'Delete post' }), 'destructive'],
    [rawControl({ name: 'Pay now' }), 'destructive'],
    [rawControl({ name: 'Invite teammates' }), 'destructive'],
    [rawControl({ name: 'Send' }), 'destructive'],
    [rawControl({ name: 'Approve' }), 'destructive'],
    [rawControl({ name: 'Sign out' }), 'session'],
    [rawControl({ name: 'Continue with Google' }), 'outbound'],
    [rawControl({ role: 'link', name: 'Docs', href: 'https://docs.other.com/x' }), 'outbound'],
    [rawControl({ role: 'link', name: 'Mail us', href: 'mailto:hi@flayr.social' }), 'outbound'],
    [rawControl({ role: 'link', name: 'Report', href: 'https://flayr.social/r.pdf', download: true }), 'download'],
    [rawControl({ name: 'Next', isSubmit: true, inForm: true }), 'form-submit'],
    [rawControl({ role: 'link', name: 'Checkout', href: 'https://flayr.social/checkout' }), 'destructive'],
    [rawControl({ role: 'link', name: 'Pricing', href: 'https://flayr.social/pricing' }), null],
    [rawControl({ role: 'link', name: 'Create account', href: 'https://flayr.social/sign-up' }), null],
    [rawControl({ name: 'Create account' }), 'destructive'],
    [rawControl({ name: 'Open menu' }), null],
    [rawControl({ role: 'tab', name: 'Monthly' }), null],
    [rawControl({ name: 'Likely winners' }), null],
    [rawControl({ name: 'Facebook' }), null],
    [rawControl({ name: 'Book a demo' }), 'destructive'],
    [rawControl({ role: 'link', name: 'Read the case study: a channel that publishes itself', href: 'https://flayr.social/case-studies/x' }), null],
    [rawControl({ role: 'link', name: 'Account', href: 'https://flayr.social/settings/delete-account' }), 'destructive'],
    [rawControl({ role: 'link', name: 'Delete my data', href: 'https://flayr.social/privacy' }), 'destructive'],
  ];
  for (const [c, want] of cases) {
    assert.equal(safety.classify(c)?.kind ?? null, want, `${c.role} "${c.name}" ${c.href ?? ''}`);
  }
});

test('allowedOrigins and allowPatterns widen what is safe', () => {
  const s = makeSafety({ ...DEFAULTS.safety, allowedOrigins: ['https://dev.flayr.social'], allowPatterns: ['^save view$'] }, 'https://flayr.social');
  assert.equal(s.classify(rawControl({ role: 'link', name: 'Dev', href: 'https://dev.flayr.social/a' })), null);
  assert.equal(s.classify(rawControl({ name: 'Save view' })), null);
  assert.ok(s.isAllowedUrl('https://flayr.social/x'));
  assert.ok(!s.isAllowedUrl('https://evil.test/'));
  assert.ok(!s.isAllowedUrl('not a url'));
});

test('WebSocket guard drops Convex mutations and actions, lets queries and auth through', async () => {
  const { wsGuard } = await import('../src/actions.ts');
  const g = wsGuard(DEFAULTS.safety.webSocketBlock);
  const convex = 'wss://happy-otter-123.convex.cloud/api/1.17.0/sync';
  assert.equal(g.drop(convex, JSON.stringify({ type: 'Mutation', requestId: 1, udfPath: 'posts:create', args: [{}] })), true);
  assert.equal(g.drop(convex, JSON.stringify({ type: 'Action', requestId: 2, udfPath: 'ai:generate', args: [{}] })), true);
  assert.equal(g.drop(convex, JSON.stringify({ type: 'ModifyQuerySet', baseVersion: 0, newVersion: 1, modifications: [] })), false);
  assert.equal(g.drop(convex, JSON.stringify({ type: 'Authenticate', tokenType: 'User', value: 'jwt' })), false);
  assert.equal(g.drop(convex, Buffer.from('{"type":"Mutation"}')), false, 'binary frames are not text protocol');
  assert.equal(g.drop('wss://example.com/socket', '{"type":"Mutation"}'), false, 'other sockets are not guarded');
  assert.ok(g.guards[0].url.test(convex));
});
