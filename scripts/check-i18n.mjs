#!/usr/bin/env node
// Fails when locale catalogs drift or UI source hardcodes Chinese text.
// Run: node scripts/check-i18n.mjs
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = 'apps/desktop/src';
const ZH = `${ROOT}/locales/zh-CN/translation.json`;
const EN = `${ROOT}/locales/en-US/translation.json`;
const CJK = /[㐀-鿿]/;
const ALLOWED = new Set([
  // Chinese grammar and paths required to parse Chinese workflow descriptions.
  `${ROOT}/designer/generate.ts`,
  // Chinese prompt sent to the AI explain feature.
  `${ROOT}/runtime/aiExplain.ts`,
]);

function flatten(value, prefix = '') {
  if (typeof value === 'string') return [[prefix, value]];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) =>
    flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

const problems = [];
const zh = flatten(JSON.parse(fs.readFileSync(ZH, 'utf8')));
const en = flatten(JSON.parse(fs.readFileSync(EN, 'utf8')));
const zhKeys = new Set(zh.map(([key]) => key));
const enKeys = new Set(en.map(([key]) => key));

for (const key of zhKeys) {
  if (!enKeys.has(key)) problems.push(`missing in en-US: ${key}`);
}
for (const key of enKeys) {
  if (!zhKeys.has(key)) problems.push(`missing in zh-CN: ${key}`);
}
for (const [key, text] of zh) {
  if (!text.trim()) problems.push(`empty zh-CN message: ${key}`);
}
for (const [key, text] of en) {
  if (!text.trim()) problems.push(`empty en-US message: ${key}`);
  if (CJK.test(text)) problems.push(`Chinese text in en-US: ${key} => ${text.slice(0, 60)}`);
}

function walk(root, out = []) {
  for (const name of fs.readdirSync(root)) {
    const p = path.join(root, name);
    const stat = fs.statSync(p);
    const normalized = p.split(path.sep).join('/');
    if (stat.isDirectory()) {
      if (!/locales|node_modules|i18n/.test(p)) walk(p, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) {
      out.push(normalized);
    }
  }
  return out;
}

for (const file of walk(ROOT)) {
  if (ALLOWED.has(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (CJK.test(node.text)) {
        problems.push(`${file}:${lineOf(node)} hardcoded Chinese: ${node.text.slice(0, 60)}`);
      }
    } else if (ts.isJsxText(node)) {
      if (CJK.test(node.getText(source))) {
        problems.push(`${file}:${lineOf(node)} hardcoded JSX Chinese`);
      }
    } else if (ts.isTemplateExpression(node) && CJK.test(node.getText(source))) {
      problems.push(`${file}:${lineOf(node)} hardcoded Chinese template`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

if (problems.length) {
  console.error(`i18n check failed (${problems.length} problems):`);
  for (const problem of problems.slice(0, 100)) console.error(`- ${problem}`);
  process.exit(1);
}
console.log(`i18n check passed: ${zhKeys.size} keys across zh-CN and en-US`);
