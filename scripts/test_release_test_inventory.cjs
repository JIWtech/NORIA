// Guarda do inventário de testes: todo scripts/test_*.cjs roda no release ou está fora com motivo explícito.
// Sem isso, um teste fora do runner quebra sem aviso (caso de 27/11 a 03/12).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { releaseFiles, outsideRelease, needsExports } = require('./lib/release_tests.cjs');

const root = path.resolve(__dirname, '..');
const scriptTests = fs.readdirSync(__dirname)
  .filter(name => /^test_.+\.cjs$/.test(name))
  .map(name => `scripts/${name}`);
const inRelease = new Set(releaseFiles());

test('todo teste de scripts/ roda no release ou tem motivo para ficar fora', () => {
  const orphans = scriptTests.filter(file => !inRelease.has(file) && !Object.hasOwn(outsideRelease, file));
  assert.deepEqual(orphans, [], 'inclua no release ou registre o motivo em scripts/lib/release_tests.cjs');
});

test('arquivos do release existem e não se repetem', () => {
  const files = releaseFiles();
  assert.deepEqual(files.filter(file => !fs.existsSync(path.join(root, file))), []);
  assert.deepEqual(files.filter((file, index) => files.indexOf(file) !== index), []);
});

test('os testes que dependem dos exports fazem parte do release', () => {
  assert.deepEqual([...needsExports].filter(file => !inRelease.has(file)), []);
  assert.equal(releaseFiles({ exports: false }).length, releaseFiles().length - needsExports.size);
});

test('a lista de exceções só cita arquivos que existem e estão fora do release', () => {
  const entries = Object.entries(outsideRelease);
  assert.deepEqual(entries.filter(([file]) => !fs.existsSync(path.join(root, file))).map(([file]) => file), []);
  assert.deepEqual(entries.filter(([file]) => inRelease.has(file)).map(([file]) => file), []);
  assert.deepEqual(entries.filter(([, reason]) => typeof reason !== 'string' || !reason.trim()).map(([file]) => file), []);
});
