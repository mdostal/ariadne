// `ariadne parity` (docs/parity.md): the source scan, permanent ids, and what a refactor may and may not do.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parityCommand } from '../src/cli/parity.ts';
import { liveReport } from '../src/parity/live.ts';
import { foldRoute, routeServes, type Inventory, type Item, type Register } from '../src/parity/model.ts';
import { checkParity, emptyRegister, readDecisions, updateRegister, type Check } from '../src/parity/register.ts';
import { parityMarkdown } from '../src/parity/report.ts';
import { routeOf, scan } from '../src/parity/scan.ts';
import { sampleGraph } from './helpers.ts';

const APP = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'parity-app');
const tmp = mkdtempSync(join(tmpdir(), 'ariadne-parity-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const base = scan(APP);
const reg = updateRegister(emptyRegister('app', '.'), base, null);
const control = (inv: Inventory, label: string): Item => {
  const hit = inv.items.find((i) => i.kind === 'control' && i.labels.includes(label));
  assert.ok(hit, `no control "${label}"`);
  return hit;
};
const names = (inv: Inventory, kind: Item['kind']): string[] => inv.items.filter((i) => i.kind === kind).map((i) => i.name).sort();

let n = 0;
/** The check of a copy of the fixture after `change`. */
function refactor(change: (at: (f: string) => string, edit: (f: string, from: string, to: string) => void) => void): { check: Check; inv: Inventory; dir: string } {
  const dir = join(tmp, `app-${n++}`);
  cpSync(APP, dir, { recursive: true });
  const at = (f: string): string => join(dir, f);
  change(at, (f, from, to) => {
    const text = readFileSync(at(f), 'utf8');
    assert.ok(text.includes(from), `${f} has no ${from}`);
    writeFileSync(at(f), text.replaceAll(from, to));
  });
  const inv = scan(dir);
  return { check: checkParity(reg, inv), inv, dir };
}
const failing = (c: Check): string[] => c.results.filter((r) => r.fails).map((r) => `${r.status} ${r.feature.kind} ${r.feature.name}`).sort();

test('routes: groups, slots and intercepted segments fold away; dynamic segments serve concrete paths', () => {
  assert.equal(routeOf(['(main)', 'posts', '@modal', '(.)edit']), '/posts/edit');
  assert.equal(foldRoute('/a/[id]/[...rest]'), '/a/*/**');
  assert.ok(routeServes('/posts/*', '/posts/12?tab=x'));
  assert.ok(!routeServes('/posts', '/posts/12'));
  assert.ok(routeServes('/docs/**', '/docs/a/b'));
});

test('scan: pages, ways in, server calls and choices', () => {
  assert.deepEqual(names(base, 'page'), ['/billing', '/hidden', '/posts', '/posts/*']);
  // /hidden has no link anywhere, so it has no door.
  assert.deepEqual(names(base, 'door'), ['/billing', '/billing?tab=plan', '/posts', '/posts/*']);
  assert.deepEqual(names(base, 'call'), ['POST /api/posts/*', 'posts.archive']);
  assert.deepEqual(base.items.filter((i) => i.kind === 'choices').map((i) => i.choices), [['Drafts', 'Live']]);
  assert.deepEqual(base.endpoints, ['POST /api/posts/*']);
  assert.deepEqual(base.redirects, [{ source: '/old-posts/*', destination: '/posts/*' }]);
});

test('scan: a handler is followed to its server call through a hook and through a parent’s prop', () => {
  assert.deepEqual(control(base, 'Publish now').calls, ['POST /api/posts/*']);
  assert.deepEqual(control(base, 'Publish now').labels, ['Publishing…', 'Publish now']);
  assert.deepEqual(control(base, 'Archive').calls, ['posts.archive']);
  assert.deepEqual(control(base, 'Schedule for later').calls, []);
});

test('scan: code no page reaches, and the dead side of a literal condition, are not features', () => {
  const labels = base.items.flatMap((i) => i.labels);
  assert.ok(!labels.includes('Old menu'), 're-exported from the barrel, never rendered');
  assert.ok(!labels.includes('Never shown'));
  assert.deepEqual(base.stats.deadFiles, ['src/components/shell/OldSidebar.tsx']);
});

test('scan: a field takes the label around it; a shell control is on its layout', () => {
  const title = base.items.find((i) => i.element === 'input')!;
  assert.deepEqual(title.labels, ['Title']);
  assert.deepEqual(base.routeSets[control(base, 'Posts').routes], ['layout /']);
});

test('scan: refuses a directory without an app router', () => {
  assert.throws(() => scan(tmp), /no app\/ or src\/app\/ directory/);
});

test('register: ids are unique, stable between runs, and the same checkout passes', () => {
  assert.equal(new Set(reg.features.map((f) => f.id)).size, reg.features.length);
  assert.deepEqual(updateRegister(emptyRegister('app', '.'), scan(APP), null).features.map((f) => f.id), reg.features.map((f) => f.id));
  const c = checkParity(reg, scan(APP));
  assert.ok(c.passed);
  assert.equal(c.counts.same, reg.features.length);
  assert.equal(c.counts.added, 0);
});

test('a component moved to another folder keeps its features, and their ids', () => {
  const { check, inv } = refactor((at, edit) => {
    mkdirSync(at('src/components/editor'));
    renameSync(at('src/components/posts/PostEditor.tsx'), at('src/components/editor/PostEditor.tsx'));
    edit('src/app/(main)/posts/[id]/page.tsx', '@/components/posts/PostEditor', '@/components/editor/PostEditor');
  });
  assert.ok(check.passed, failing(check).join('\n'));
  assert.ok(check.counts.moved >= 3);
  const id = (r: Register): string => r.features.find((f) => f.labels.includes('Publish now'))!.id;
  const next = updateRegister(reg, inv, null);
  assert.equal(id(next), id(reg));
  assert.equal(next.features.find((f) => f.id === id(reg))!.file, 'src/components/editor/PostEditor.tsx');
});

test('a new label on the same button is a rename, not a loss', () => {
  const { check } = refactor((_at, edit) => edit('src/components/posts/PostRow.tsx', '>Archive<', '>Put away<'));
  assert.ok(check.passed, failing(check).join('\n'));
  assert.equal(check.counts.renamed, 1);
});

test('a component still imported but no longer rendered takes its features with it', () => {
  const { check } = refactor((_at, edit) => edit('src/app/(main)/posts/[id]/page.tsx', 'return <PostEditor />', 'return null'));
  assert.ok(!check.passed);
  assert.deepEqual(failing(check), ['missing call POST /api/posts/*', 'missing control Publishing…', 'missing control Schedule for later', 'missing control Title']);
  assert.deepEqual(check.orphaned, ['src/components/posts/PostEditor.tsx']);
  // "Cancel" only leaves the form: reported, not failed.
  assert.ok(check.counts.notJudged >= 1);
});

test('a menu entry dropped from the sidebar loses the only way to its page', () => {
  const { check } = refactor((_at, edit) => edit('src/components/shell/Sidebar.tsx', "  { label: 'Billing', href: '/billing?tab=plan' },\n", ''));
  assert.deepEqual(failing(check), ['missing control Billing', 'missing door /billing', 'missing door /billing?tab=plan']);
});

test('a button whose handler was emptied is there but does nothing', () => {
  const { check } = refactor((_at, edit) => edit('src/components/posts/PostEditor.tsx', '() => setOpen(!open)', '() => {}'));
  assert.deepEqual(failing(check), ['rewired control Schedule for later']);
  const lost = refactor((_at, edit) => edit('src/components/posts/PostRow.tsx', '<button onClick={onArchive}>Archive', '<button onClick={() => console.log(id)}>Archive'));
  assert.ok(failing(lost.check).includes('rewired control Archive'));
});

test('a choice taken off a list is named', () => {
  const { check } = refactor((_at, edit) => edit('src/app/(main)/posts/page.tsx', "{ id: 'live', label: 'Live' }", "{ id: 'all', label: 'Everything' }"));
  const r = check.results.find((x) => x.fails)!;
  assert.equal(r.feature.kind, 'choices');
  assert.deepEqual(r.lost, ['Live']);
});

test('an endpoint the app stopped serving fails the call to it', () => {
  const { check } = refactor((at) => rmSync(at('src/app/api'), { recursive: true }));
  assert.deepEqual(failing(check), ['missing call POST /api/posts/*']);
});

test('a page replaced by a redirect to a page that exists has moved', () => {
  const { check } = refactor((at, edit) => {
    renameSync(at('src/app/(main)/billing'), at('src/app/(main)/plan'));
    edit('src/components/shell/Sidebar.tsx', '/billing?tab=plan', '/plan');
    edit('next.config.ts', 'return [', "return [{ source: '/billing', destination: '/plan' }, ");
  });
  assert.equal(check.results.find((r) => r.feature.kind === 'page' && r.feature.name === '/billing')!.status, 'moved');
  assert.deepEqual(failing(check), ['missing door /billing?tab=plan']);
});

test('one item answers for one feature: two equal buttons need two', () => {
  const twice: Register = { ...reg, features: [...reg.features, { ...reg.features.find((f) => f.labels.includes('Archive'))!, id: 'x.second' }] };
  const c = checkParity(twice, base);
  assert.equal(c.counts.failing, 1);
});

test('decisions: a sign-off needs a reason, a person, a real replacement and an exact count', () => {
  const { inv } = refactor((_at, edit) => edit('src/components/shell/Sidebar.tsx', "  { label: 'Billing', href: '/billing?tab=plan' },\n", ''));
  const check = (d: object[], approvers?: string[]): Check => checkParity(reg, inv, { decisions: readDecisions({ decisions: d }), approvers });
  const by = { reason: 'Billing moves to the account menu', by: 'owner' };
  assert.throws(() => check([{ id: 'x', status: 'removed' }]), /needs a "reason"[\s\S]*needs "by"/);
  assert.throws(() => check([{ id: 'x', status: 'moved', ...by }]), /needs "into"/);
  assert.match(check([{ id: 'billing.*', status: 'removed', ...by }]).decisionProblems[0], /say "count": \d/);
  assert.match(check([{ file: 'src/components/shell/Sidebar.tsx', kind: 'control', count: 1, status: 'moved', into: { route: '/nowhere' }, ...by }]).decisionProblems[0], /not in the scan/);
  assert.match(check([{ id: 'nothing.like-this', status: 'removed', ...by }]).decisionProblems[0], /covers nothing/);
  assert.match(check([{ file: '**', count: 3, status: 'removed', ...by }], ['someone-else']).decisionProblems[0], /not an approver/);
  const ok = check([{ file: 'src/components/shell/Sidebar.tsx', count: 3, status: 'merged', into: { route: '/billing' }, ...by }]);
  assert.ok(ok.passed, ok.decisionProblems.join('\n'));
  assert.equal(ok.counts.signedOff, 3);
  assert.match(parityMarkdown(ok), /Signed off \(3\)[\s\S]*owner: Billing moves/);
});

// The holes an adversarial review found (2026-12-13): each of these passed, or failed, wrongly.
const EDITOR = 'src/components/posts/PostEditor.tsx';
const ROW = 'src/components/posts/PostRow.tsx';
const LIST = 'src/components/posts/PostList.tsx';
const POST_PAGE = 'src/app/(main)/posts/[id]/page.tsx';
type Change = Parameters<typeof refactor>[0];

/** Registers `before`, applies `change` on top, checks. */
function against(before: Change, change: Change): Check {
  const first = refactor(before);
  const r = updateRegister(emptyRegister('app', '.'), first.inv, null);
  return checkParity(r, refactor((at, edit) => (before(at, edit), change(at, edit))).inv);
}

const none: Change = () => {};
const losses: [string, Change, Change, string][] = [
  ['a false constant', none, (_a, e) => (e(EDITOR, 'export function', 'const SHOW = false\n\nexport function'), e(EDITOR, '<button type="button" onClick={() => setOpen(!open)}>Schedule for later</button>', '{SHOW && <button type="button" onClick={() => setOpen(!open)}>Schedule for later</button>}')), 'Schedule for later'],
  ['an early return above the old markup', none, (_a, e) => e(EDITOR, '  return (\n    <form', '  return null\n  return (\n    <form'), 'Schedule for later'],
  ['a local render function nobody calls', none, (_a, e) => (e(ROW, '  return (', '  const renderArchive = () => <button onClick={onArchive}>Archive</button>\n  return ('), e(ROW, '\n      <button onClick={onArchive}>Archive</button>', '')), 'Archive'],
  ['a displayName on a component that is not rendered', (_a, e) => (e(EDITOR, 'export function PostEditor', 'export const SIZE = 1\n\nexport function PostEditor'), e(POST_PAGE, '<PostEditor />', '<PostEditor key={SIZE} />'), e(POST_PAGE, '{ PostEditor }', '{ PostEditor, SIZE }')), (at, e) => (e(POST_PAGE, '<PostEditor key={SIZE} />', '<p>{SIZE}</p>'), writeFileSync(at(EDITOR), `${readFileSync(at(EDITOR), 'utf8')}PostEditor.displayName = 'PostEditor'\n`)), 'Schedule for later'],
  ['a namespace import whose member is not rendered', (_a, e) => (e(POST_PAGE, 'import { PostEditor }', 'import * as Posts'), e(POST_PAGE, '<PostEditor />', '<Posts.PostEditor />')), (_a, e) => e(POST_PAGE, '<Posts.PostEditor />', '<p>{Posts.SIZE}</p>'), 'Schedule for later'],
  ['a layout that stopped rendering its pages', none, (_a, e) => e('src/app/layout.tsx', '{children}</div>', '</div>'), 'Schedule for later'],
  ['a wrapper that stopped rendering its children', (at, e) => (writeFileSync(at('src/components/posts/Card.tsx'), 'export function Card({ children }: { children: React.ReactNode }) {\n  return <div>{children}</div>\n}\n'), e(POST_PAGE, 'return <PostEditor />', 'return <Card><PostEditor /></Card>'), e(POST_PAGE, 'import {', "import { Card } from '@/components/posts/Card'\nimport {")), (_a, e) => e('src/components/posts/Card.tsx', '{children}</div>', '</div>'), 'Schedule for later'],
  ['a page hidden behind a redirect', none, (_a, e) => e('next.config.ts', 'return [', "return [{ source: '/billing', destination: '/posts' }, "), 'All posts'],
  ['a field swapped for another under the same heading', (_a, e) => e(EDITOR, '<label>Title <input onChange={() => {}} /></label>', '<section>Details <input aria-label="Street" onChange={() => open} /></section>'), (_a, e) => e(EDITOR, 'aria-label="Street" onChange={() => open}', 'aria-label="Coupon" onChange={() => saving}'), 'Street'],
  ['an async handler with only a comment left', none, (_a, e) => e(EDITOR, '() => setOpen(!open)', 'async () => { /* later */ }'), 'Schedule for later'],
  ['a named handler with an empty body', none, (_a, e) => (e(EDITOR, '() => setOpen(!open)', 'schedule'), e(EDITOR, '  return (\n    <form', '  const schedule = () => {}\n  return (\n    <form')), 'Schedule for later'],
  ['a string in a list of tabs', (_a, e) => (e('src/app/(main)/posts/page.tsx', "[{ id: 'drafts', label: 'Drafts' }, { id: 'live', label: 'Live' }]", "['Drafts', 'Live']"), e('src/app/(main)/posts/page.tsx', '<button key={t.id} onClick={() => setTab(t.id)}>{t.label}</button>', '<button key={t} onClick={() => setTab(t)}>{t}</button>')), (_a, e) => e('src/app/(main)/posts/page.tsx', "['Drafts', 'Live']", "['Drafts', 'Old']"), 'Drafts / Live'],
  ['a button named by a translation key', (_a, e) => e(EDITOR, '>Schedule for later<', ">{t('post.schedule')}<"), (_a, e) => e(EDITOR, "<button type=\"button\" onClick={() => setOpen(!open)}>{t('post.schedule')}</button>", ''), 'post.schedule'],
  ['a server action swapped for another', (at, e) => (writeFileSync(at('src/app/actions.ts'), "'use server'\nexport async function createInvoice() {}\nexport async function voidInvoice() {}\n"), e(EDITOR, 'onSubmit={(e) => e.preventDefault()}', 'action={createInvoice}'), e(EDITOR, 'import { useState }', "import { createInvoice, voidInvoice } from '@/app/actions'\nimport { useState }")), (_a, e) => e(EDITOR, 'action={createInvoice}', 'action={voidInvoice}'), 'action createInvoice'],
];
for (const [what, before, change, gone] of losses) {
  test(`a loss is caught: ${what}`, () => {
    const c = against(before, change);
    assert.ok(c.results.some((r) => r.fails && (r.feature.name === gone || r.feature.labels.includes(gone))), `not caught; failing: ${failing(c).join(', ') || 'nothing'}`);
  });
}

const faithful: [string, Change][] = [
  ['memo around a default export', (_a, e) => (e(ROW, 'export function PostRow', 'function PostRow'), e(ROW, "import Link from 'next/link'", "import { memo } from 'react'\nimport Link from 'next/link'\n\nexport default memo(PostRow)"), e(LIST, 'import { PostRow }', 'import PostRow'))],
  ['a lazy import', (_a, e) => e(LIST, "import { PostRow } from './PostRow'", "import { lazy } from 'react'\nconst PostRow = lazy(() => import('./PostRow').then((m) => ({ default: m.PostRow })))")],
  ['props taken as one object', (_a, e) => (e(ROW, '{ id, href, onArchive }: {', 'props: {'), e(ROW, '${id}', '${props.id}'), e(ROW, 'onClick={onArchive}', 'onClick={props.onArchive}'))],
  ['a prop under another local name', (_a, e) => (e(ROW, '{ id, href, onArchive }: {', '{ id, href, onArchive: archive }: {'), e(ROW, 'onClick={onArchive}', 'onClick={archive}'))],
  ['spread props', (_a, e) => e(LIST, 'onArchive={() => archive({ id: \'1\' })}', "{...{ onArchive: () => archive({ id: '1' }) }}")],
  ['a hook that returns the mutation itself', (at, e) => (writeFileSync(at('src/hooks/useArchive.ts'), "import { useMutation } from 'convex/react'\nimport { api } from '@/../convex/_generated/api'\n\nexport function useArchive() {\n  return useMutation(api.posts.archive)\n}\n"), e(LIST, 'useMutation(api.posts.archive)', 'useArchive()'), e(LIST, "import { useMutation } from 'convex/react'\nimport { api } from '@/../convex/_generated/api'", "import { useArchive } from '@/hooks/useArchive'"))],
  ['a hook kept whole', (_a, e) => (e(EDITOR, 'const { publish, saving } = usePublish', 'const post = usePublish'), e(EDITOR, 'void publish()', 'void post.publish()'), e(EDITOR, '{saving ?', '{post.saving ?'))],
  ['a handler written inside the returned object', (_a, e) => (e('src/hooks/usePublish.ts', '  const publish = async () => {\n    setSaving(true)\n    await fetch(`/api/posts/${id}`, { method: \'POST\' })\n  }\n', ''), e('src/hooks/usePublish.ts', '{ publish, saving }', "{ publish: async () => { setSaving(true); await fetch(`/api/posts/${id}`, { method: 'POST' }) }, saving }"))],
  ['a context between the hook and the button', (at, e) => {
    writeFileSync(at('src/components/posts/ctx.tsx'), "import { createContext, useContext } from 'react'\nimport { usePublish } from '@/hooks/usePublish'\n\nconst PostContext = createContext(null)\nexport function PostProvider({ children }) {\n  const { publish, saving } = usePublish('1')\n  return <PostContext.Provider value={{ publish, saving }}>{children}</PostContext.Provider>\n}\nexport const usePost = () => useContext(PostContext)\n");
    e(EDITOR, "import { usePublish } from '@/hooks/usePublish'", "import { usePost } from './ctx'");
    e(EDITOR, "usePublish('1')", 'usePost()');
    e(POST_PAGE, '<PostEditor />', '<PostProvider><PostEditor /></PostProvider>');
    e(POST_PAGE, 'import {', "import { PostProvider } from '@/components/posts/ctx'\nimport {");
  }],
  ['fetch with its options in a variable', (_a, e) => e('src/hooks/usePublish.ts', "await fetch(`/api/posts/${id}`, { method: 'POST' })", "const init = { method: 'POST' }\n    await fetch(`/api/posts/${id}`, init)")],
  ['the server API re-exported by the app', (at, e) => (writeFileSync(at('src/lib-api.ts'), "export { api } from '../convex/_generated/api'\n"), e(LIST, '@/../convex/_generated/api', '@/lib-api'))],
  ['routes kept in a constant object', (at, e) => (writeFileSync(at('src/routes.ts'), "export const ROUTES = { posts: '/posts', billing: '/billing?tab=plan' } as const\n"), e('src/components/shell/Sidebar.tsx', "href: '/posts'", 'href: ROUTES.posts'), e('src/components/shell/Sidebar.tsx', "href: '/billing?tab=plan'", 'href: ROUTES.billing'), e('src/components/shell/Sidebar.tsx', 'import Link', "import { ROUTES } from '@/routes'\nimport Link"))],
  ['tsconfig paths moved to a base config', (at) => (writeFileSync(at('tsconfig.base.json'), '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }'), writeFileSync(at('tsconfig.json'), '{ "extends": "./tsconfig.base.json" }'))],
  ['a component moved to a workspace package', (at, e) => {
    mkdirSync(at('packages/editor/src'), { recursive: true });
    writeFileSync(at('packages/editor/package.json'), '{ "name": "@acme/editor", "main": "./src/index.ts" }');
    writeFileSync(at('packages/editor/src/index.ts'), "export { PostEditor } from './PostEditor'\n");
    renameSync(at(EDITOR), at('packages/editor/src/PostEditor.tsx'));
    e('packages/editor/src/PostEditor.tsx', '@/hooks/usePublish', '../../../src/hooks/usePublish');
    e(POST_PAGE, '@/components/posts/PostEditor', '@acme/editor');
  }],
];
for (const [what, change] of faithful) {
  test(`a faithful refactor passes: ${what}`, () => {
    const { check, inv } = refactor(change);
    assert.ok(check.passed, failing(check).join('\n'));
    assert.deepEqual(inv.stats.unresolved, []);
  });
}

test('a switch: both sides are there, and --assume checks the new one alone', () => {
  const { dir } = refactor((at, e) => {
    writeFileSync(at('src/components/posts/NewEditor.tsx'), readFileSync(at(EDITOR), 'utf8').replace('PostEditor()', 'NewEditor()').replace(/\n.*Schedule for later.*/, ''));
    e(POST_PAGE, '  return <PostEditor />', '  const menuV2 = useSwitch()\n  if (menuV2) return <NewEditor />\n  return <PostEditor />');
    e(POST_PAGE, 'import {', "import { NewEditor } from '@/components/posts/NewEditor'\nimport {");
    writeFileSync(at('src/components/shell/menu.ts'), "export const NEXT = [{ label: 'Plan and credits', href: '/billing?tab=plan' }, { label: 'Posts', href: '/posts' }]\n");
    e('src/components/shell/Sidebar.tsx', 'nav.map', '(menuV2 ? NEXT : nav).map');
    e('src/components/shell/Sidebar.tsx', 'import Link', "import { NEXT } from './menu'\nimport Link");
  });
  assert.ok(checkParity(reg, scan(dir)).passed);
  const on = checkParity(reg, scan(dir, { assume: { menuV2: true } }));
  assert.deepEqual(failing(on), ['missing control Schedule for later']);
  // The Billing entry has a new name and a new file, and is still the way to the same page.
  assert.equal(on.results.find((r) => r.feature.labels.includes('Billing'))!.now!.labels[0], 'Plan and credits');
  assert.match(parityMarkdown(on), /with `menuV2 = true`/);
  assert.ok(checkParity(reg, scan(dir, { assume: { menuV2: false } })).passed);
});

test('a component dropped from one of its two pages is named, and fails with strict', () => {
  const both: Change = (_a, e) => (e('src/app/(main)/billing/page.tsx', '<Link href="/posts">All posts</Link>', '<><Link href="/posts">All posts</Link><PostEditor /></>'), e('src/app/(main)/billing/page.tsx', 'import Link', "import { PostEditor } from '@/components/posts/PostEditor'\nimport Link"));
  const r = updateRegister(emptyRegister('app', '.'), refactor(both).inv, null);
  const c = checkParity(r, base);
  assert.ok(c.passed);
  assert.ok(c.counts.fewerPages >= 3);
  assert.match(parityMarkdown(c), /`PostEditor` \(`src\/components\/posts\/PostEditor.tsx`\) is no longer on `\/billing`/);
  assert.ok(!checkParity(r, base, { strict: true }).passed);
});

test('an import that leads nowhere is reported, not skipped in silence', () => {
  const { check } = refactor((_a, e) => e(POST_PAGE, '@/components/posts/PostEditor', '@/components/posts/Gone'));
  assert.ok(!check.passed);
  assert.deepEqual(check.unresolved, ['@/components/posts/Gone']);
  assert.match(parityMarkdown(check), /Imports that could not be followed/);
});

test('register: a map names the group and area of each feature by its place in the source', () => {
  const r = updateRegister(reg, base, { groups: [{ id: 'posts.editor', name: 'Editor', area: 'Create', source: ['src/components/posts/PostEditor.tsx:5'] }] });
  const f = r.features.find((x) => x.labels.includes('Publish now'))!;
  assert.deepEqual([f.group, f.area], ['posts.editor', 'Create']);
  assert.match(parityMarkdown(checkParity(r, base)), /\| Create \| \d+ \| 0 \| 0 \|/);
});

test('live: a control on screen in the baseline crawl and not in this one is named', () => {
  const crawl = (name: string) => {
    const g = sampleGraph();
    g.states = [{ ...g.states[0], url: 'https://x.test/posts/7', controls: [{ ...g.states[0].controls[0], name, visibility: 'visible' }] }] as typeof g.states;
    return g;
  };
  const c = checkParity(reg, base);
  const pages = base.items.filter((i) => i.kind === 'page');
  const live = liveReport(c, pages, (i) => base.routeSets[i.routes], [crawl('Something else')], [crawl('Publish now')]);
  assert.deepEqual(live.pagesSeen, ['/posts/*']);
  assert.deepEqual(live.gone.map((r) => r.feature.name), ['Publishing…']);
  assert.equal(liveReport(c, pages, (i) => base.routeSets[i.routes], [crawl('Publish now')], []).seen, 1);
});

test('CLI: register, check and the exit codes; a register is not moved past an unexplained loss', () => {
  const quiet = { log: console.error, out: process.stdout.write.bind(process.stdout) };
  console.error = () => {};
  process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    const file = join(tmp, 'register.json');
    assert.equal(parityCommand(['register', '--src', APP, '--out', file, '--name', 'app']), 0);
    assert.equal((JSON.parse(readFileSync(file, 'utf8')) as Register).features.length, reg.features.length);
    assert.equal(parityCommand(['check', '--register', file, '--src', APP, '--json', join(tmp, 'c.json')]), 0);
    const { dir } = refactor((_at, edit) => edit('src/app/(main)/posts/[id]/page.tsx', 'return <PostEditor />', 'return null'));
    const before = readFileSync(file, 'utf8');
    assert.equal(parityCommand(['check', '--register', file, '--src', dir, '--md', join(tmp, 'c.md')]), 1);
    assert.match(readFileSync(join(tmp, 'c.md'), 'utf8'), /Gone, and nobody signed it off \(4\)/);
    assert.equal(parityCommand(['register', '--src', dir, '--out', file]), 1);
    assert.equal(readFileSync(file, 'utf8'), before);
    writeFileSync(join(tmp, 'bad.json'), '{ "decisions": [{}] }');
    assert.equal(parityCommand(['check', '--register', file, '--src', APP, '--decisions', join(tmp, 'bad.json')]), 2);
    assert.equal(parityCommand(['check', '--register', file, '--src', APP, '--assume', 'menuV2']), 2);
    assert.equal(parityCommand(['check', '--src', APP]), 2);
    assert.equal(parityCommand([]), 2);
  } finally {
    console.error = quiet.log;
    process.stdout.write = quiet.out;
  }
});
