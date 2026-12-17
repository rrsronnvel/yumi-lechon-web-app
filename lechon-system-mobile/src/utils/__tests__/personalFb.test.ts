import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { isPersonalFbOrder } from '../personalFb.ts';
import { isWalkInOrder } from '../walkIn.ts';

const readSource = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const compile = (source: string) => ts.transpileModule(source, {
  fileName: 'personalFb.test.tsx',
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function jsx(type: string | ((props: Record<string, unknown>) => unknown), props: Record<string, unknown>) {
  return typeof type === 'function' ? type(props) : { type, props };
}

const modules: Record<string, unknown> = {
  react: {},
  'react/jsx-runtime': { jsx, jsxs: jsx },
  'react-native': { StyleSheet: { create: (styles: unknown) => styles }, Text: 'Text', View: 'View' },
  '../../utils/personalFb': { isPersonalFbOrder },
  '../../utils/walkIn': { isWalkInOrder },
};
const requireModule = (id: string) => {
  assert.ok(Object.hasOwn(modules, id), id);
  return modules[id];
};

function loadBadge(file: string) {
  const exports = { default: (_props: { source?: string | null }) => null as unknown };
  runInNewContext(compile(readSource(file)), { exports, require: requireModule });
  return exports.default;
}

const PersonalFbBadge = loadBadge('../../components/orders/PersonalFbBadge.tsx');
const WalkInBadge = loadBadge('../../components/orders/WalkInBadge.tsx');

function renderedText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(renderedText).join(' ');
  if (node && typeof node === 'object' && 'props' in node)
    return renderedText((node.props as { children?: unknown }).children);
  return '';
}

function badgeUsages(file: string) {
  const source = ts.createSourceFile(file, readSource(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const personal: ts.JsxSelfClosingElement[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText();
      if (name === 'PersonalFbBadge' || name === 'WalkInBadge') {
        assert.ok(node.attributes.properties.every(ts.isJsxAttribute), 'Pass badge props explicitly');
        assert.ok(node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText() === 'source'));
        if (name === 'PersonalFbBadge') personal.push(node);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return personal;
}

function renderFragment(node: ts.JsxElement | ts.JsxSelfClosingElement, bindings: Record<string, unknown>) {
  const output = compile(`const rendered = (${node.getText()});`);
  return renderedText(runInNewContext(`${output}\nrendered;`, {
    exports: {}, require: requireModule, View: 'View', Text: 'Text', styles: {},
    PersonalFbBadge, WalkInBadge, ...bindings,
  }));
}

test('detects canonical and trimmed personal Facebook sources', () => {
  for (const source of ['Personal FB Account', '  PERSONAL fb account ', 'personal fb']) {
    assert.equal(isPersonalFbOrder({ source }), true);
    assert.equal(renderedText(PersonalFbBadge({ source })), '👤 PERSONAL FB');
  }
});

test('keeps Business FB, Walk-in and unrecorded sources out of the personal badge', () => {
  for (const source of ['Business FB Page', 'Walk-in', 'Other', '', null, undefined]) {
    assert.equal(isPersonalFbOrder({ source }), false);
    assert.equal(PersonalFbBadge({ source }), null);
  }
  assert.equal(renderedText(WalkInBadge({ source: 'Walk-in' })), '🚶 WALK-IN (WI)');
});

test('order card and dossier customer rows render the badge beside the customer name', () => {
  const item = { source: 'Personal FB Account', customerName: 'Arman Alvarico', isTrustedCustomer: true };
  for (const [file, variable] of [
    ['../../screens/OrdersScreen.tsx', 'item'],
    ['../../components/orders/OrderDossierModal.tsx', 'activeOrder'],
  ]) {
    const [badge, ...remaining] = badgeUsages(file);
    assert.equal(remaining.length, 0);
    assert.ok(badge && ts.isJsxElement(badge.parent));
    const row = renderFragment(badge.parent, { [variable]: item });
    assert.match(row, /Arman Alvarico\s+👤 PERSONAL FB/);
    const business = renderFragment(badge.parent, { [variable]: { ...item, source: 'Business FB Page' } });
    assert.doesNotMatch(business, /PERSONAL FB/);
  }
});

test('Drawer and Floor Action use the source on every card, including bookingSource for the DP tracker', () => {
  const drawer = badgeUsages('../../screens/DrawerScreen.tsx');
  assert.equal(drawer.length, 6);
  const [dpBadge, ...settlementBadges] = drawer;
  const item = { source: 'Personal FB Account', customerName: 'Arman Alvarico' };
  assert.ok(ts.isJsxElement(dpBadge.parent));
  const dpRow = renderFragment(dpBadge.parent, {
    item: { ...item, source: 'Business FB Page', bookingSource: 'Personal FB Account' }, method: 'GCash',
  });
  assert.match(dpRow, /Arman Alvarico\s+-\s+gcash\s+👤 PERSONAL FB/);
  for (const badge of settlementBadges)
    assert.equal(renderFragment(badge, { item, drop: item, pickup: item }), '👤 PERSONAL FB');

  const floorAction = badgeUsages('../../components/orders/FloorActionView.tsx');
  assert.equal(floorAction.length, 3);
  for (const badge of floorAction)
    assert.equal(renderFragment(badge, { item }), '👤 PERSONAL FB');
});
