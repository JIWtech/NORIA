import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import parser from '@babel/parser';
import traverseModule from '@babel/traverse';
import { buildDashboardView, getPeriodQuery } from '../../src/features/dashboard/utils/activityData.js';

const traverse = traverseModule.default || traverseModule;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readComponent(name) {
  return fs.readFileSync(path.join(__dirname, '../../src/features/dashboard/components', name), 'utf8');
}

function undefinedIdentifiers(code) {
  const ast = parser.parse(code, { sourceType: 'module', plugins: ['jsx'] });
  const jsGlobals = new Set([
    'React', 'Number', 'String', 'Array', 'Object', 'Math', 'Date', 'Set', 'Map',
    'Boolean', 'Intl', 'undefined', 'null', 'Infinity', 'NaN',
  ]);
  const undefinedRefs = new Set();
  traverse(ast, {
    ReferencedIdentifier(p) {
      const name = p.node.name;
      if (jsGlobals.has(name)) return;
      if (!p.scope.hasBinding(name)) undefinedRefs.add(name);
    },
  });
  return Array.from(undefinedRefs);
}

test('A8: o Dashboard aceita now em texto, número, inválido ou nulo sem TypeError', () => {
  for (const now of [null, 'data-invalida', '2026-11-21T14:30:00', new Date(2026, 10, 21, 9).getTime()]) {
    assert.doesNotThrow(() => buildDashboardView({ conversations: 1 }, 'today', now));
    assert.doesNotThrow(() => getPeriodQuery('7d', now));
  }
});

test('A8 REGRESSAO AST: componentes do Dashboard sem identificadores indefinidos e donut vazio protegido', () => {
  for (const name of ['Dashboard.jsx', 'DashboardMetrics.jsx', 'PeakActivitySection.jsx']) {
    assert.deepEqual(undefinedIdentifiers(readComponent(name)), [], name);
  }
  assert.match(readComponent('PeakActivitySection.jsx'), /stats\.total > 0/);
});

test('um só filtro de período, no topo, muda o Dashboard inteiro', () => {
  const dashboard = readComponent('Dashboard.jsx');
  assert.match(dashboard, /DASHBOARD_PERIODS\.map/);
  assert.match(dashboard, /role="radiogroup"/);
  assert.match(dashboard, /useDashboardPeriodMetrics\(/);
  assert.match(dashboard, /<DashboardMetrics[^>]*view=\{view\}/);
  assert.match(dashboard, /<PeakActivitySection[^>]*view=\{view\}/s);

  const peak = readComponent('PeakActivitySection.jsx');
  assert.doesNotMatch(peak, /radiogroup|useState/);
  for (const source of [peak, readComponent('DashboardMetrics.jsx')]) {
    assert.match(source, /export function \w+\(\{ view = null, ready = true/);
  }
});
