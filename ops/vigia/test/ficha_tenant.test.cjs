'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { montarFicha } = require('../lib/ficha_tenant.cjs');

// Raiz falsa com o mapa do simulador e as pastas de clientes, para não depender do repositório real.
function criarRaiz() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-vigia-ficha-'));
  const tenants = {
    clinica_nubia_oficial: { ext: 'n8n/sources/nubia_extension.js' },
    ic_salon: { ext: null, pasta: 'ic_saloon' },
  };
  fs.mkdirSync(path.join(raiz, 'scripts/simulador'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'scripts/simulador/tenants.cjs'), `module.exports = ${JSON.stringify(tenants)};`);
  fs.mkdirSync(path.join(raiz, 'clients/clinica_nubia_oficial/sub'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'clients/clinica_nubia_oficial/README.md'), 'segredo do conteúdo');
  fs.writeFileSync(path.join(raiz, 'clients/clinica_nubia_oficial/sub/regras.txt'), 'x');
  fs.writeFileSync(path.join(raiz, 'clients/clinica_nubia_oficial/config.sql'), 'select 1');
  // Ruído que não descreve o tenant: relatórios do simulador e histórico arquivado.
  fs.mkdirSync(path.join(raiz, 'clients/clinica_nubia_oficial/simulador/relatorios'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'clients/clinica_nubia_oficial/simulador/relatorios/r.txt'), 'z');
  fs.mkdirSync(path.join(raiz, 'clients/clinica_nubia_oficial/archive'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'clients/clinica_nubia_oficial/archive/velho.md'), 'z');
  fs.mkdirSync(path.join(raiz, 'clients/ic_saloon'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'clients/ic_saloon/infra.md'), 'y');
  return raiz;
}

test('tenant com EXT traz a EXT, é simulável e lista só .md/.txt da pasta do cliente', () => {
  const raiz = criarRaiz();
  const marcas = { 'no-ar/abc123': 'f00' };
  const ficha = montarFicha({ raiz, slug: 'clinica_nubia_oficial', marcas });
  assert.deepEqual(ficha, {
    slug: 'clinica_nubia_oficial',
    pasta: 'clients/clinica_nubia_oficial',
    ext: 'n8n/sources/nubia_extension.js',
    simulavel: true,
    documentos: ['clients/clinica_nubia_oficial/README.md', 'clients/clinica_nubia_oficial/sub/regras.txt'],
    marcas,
  });
});

test('tenant com pasta diferente do slug usa a pasta do mapa e marca motor próprio', () => {
  const ficha = montarFicha({ raiz: criarRaiz(), slug: 'ic_salon', marcas: {} });
  assert.equal(ficha.pasta, 'clients/ic_saloon');
  assert.equal(ficha.ext, null);
  assert.equal(ficha.simulavel, true);
  assert.deepEqual(ficha.documentos, ['clients/ic_saloon/infra.md']);
});

test('tenant fora do simulador não é simulável e sem pasta não tem documentos', () => {
  const ficha = montarFicha({ raiz: criarRaiz(), slug: 'wesley_automoveis', marcas: {} });
  assert.equal(ficha.simulavel, false);
  assert.equal(ficha.ext, null);
  assert.equal(ficha.pasta, 'clients/wesley_automoveis');
  assert.deepEqual(ficha.documentos, []);
});

test('a ficha nunca carrega o conteúdo dos documentos', () => {
  const ficha = montarFicha({ raiz: criarRaiz(), slug: 'clinica_nubia_oficial', marcas: {} });
  assert.equal(JSON.stringify(ficha).includes('segredo do conteúdo'), false);
});

test('raiz relativa funciona como a absoluta', () => {
  const raiz = criarRaiz();
  const relativa = path.relative(process.cwd(), raiz);
  assert.deepEqual(montarFicha({ raiz: relativa, slug: 'ic_salon' }), montarFicha({ raiz, slug: 'ic_salon' }));
});

test('slug inválido é recusado antes de montar caminhos', () => {
  assert.throws(() => montarFicha({ raiz: criarRaiz(), slug: '../etc', marcas: {} }), /slug inválido/);
});
