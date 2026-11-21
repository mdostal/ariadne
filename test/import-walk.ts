// The import-graph walker shared by the no-node:sqlite tests (test/read.test.ts, test/curves.test.ts).
// It reads every way a module can load another (import/export declarations, import(), require(),
// import types, import-equals) and records what it cannot follow (a non-literal import() or
// require(), createRequire, getBuiltinModule) as opaque.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';

export interface Imports {
  /** Every module specifier: import and export declarations, import(), require(), import types. */
  specifiers: string[];
  /** import() or require() whose argument is not a string literal, and other ways to load a module. */
  opaque: string[];
  /** Names imported from node:path. */
  fromNodePath: string[];
}

export function importsOf(file: string): Imports {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: Imports = { specifiers: [], opaque: [], fromNodePath: [] };
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteralLike(n.moduleSpecifier)) {
      const spec = n.moduleSpecifier.text;
      out.specifiers.push(spec);
      if (ts.isImportDeclaration(n) && (spec === 'node:path' || spec === 'path')) {
        const named = n.importClause?.namedBindings;
        if (named && ts.isNamedImports(named)) out.fromNodePath.push(...named.elements.map((e) => (e.propertyName ?? e.name).text));
        else out.fromNodePath.push('*');
      }
    } else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
      const arg = n.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) out.specifiers.push(arg.text);
      else out.opaque.push(`${file}: ${n.getText(sf)}`);
    } else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteralLike(n.argument.literal)) {
      out.specifiers.push(n.argument.literal.text);
    } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteralLike(n.moduleReference.expression)) {
      out.specifiers.push(n.moduleReference.expression.text);
    } else if (ts.isIdentifier(n) && ['createRequire', 'getBuiltinModule'].includes(n.text)) {
      out.opaque.push(`${file}: ${n.text}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Every module reachable from `entry` through relative specifiers, with what each one imports. */
export function walkImports(entry: string): Map<string, Imports> {
  const seen = new Map<string, Imports>();
  const todo = [entry];
  while (todo.length > 0) {
    const file = todo.pop() as string;
    if (seen.has(file)) continue;
    assert.ok(existsSync(file), `${file} is imported but does not exist`);
    const imports = importsOf(file);
    seen.set(file, imports);
    for (const spec of imports.specifiers) {
      if (spec.startsWith('.')) todo.push(resolve(dirname(file), spec));
    }
  }
  return seen;
}

export const bareSpecifiers = (mods: Map<string, Imports>): string[] =>
  [...new Set([...mods.values()].flatMap((m) => m.specifiers.filter((s) => !s.startsWith('.'))))].sort();

/**
 * The build-time-resolved paths in `text` (the source of `file`): every `import.meta` meta-property
 * (url, dirname, filename, resolve, or bare) and every `__dirname` identifier, found as syntax nodes.
 * Code reachable from src/read is bundled into the UI server, where these point at the bundle, not
 * the source tree (builder brief, "UI bundle gate"). Comments and string or template literals that
 * merely mention them are not syntax nodes, so they never match. Returns each use as printed.
 */
export function buildTimePaths(file: string, text: string = readFileSync(file, 'utf8')): string[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.js') || file.endsWith('.mjs') ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) found.push('import.meta');
    else if (ts.isIdentifier(n) && n.text === '__dirname') found.push('__dirname');
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** The modules reachable from `entry` that use a build-time-resolved path (buildTimePaths). */
export function buildTimePathUses(entry: string): string[] {
  return [...walkImports(entry).keys()].filter((f) => buildTimePaths(f).length > 0);
}
