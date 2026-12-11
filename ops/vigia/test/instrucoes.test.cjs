'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '../../..');
const INSTRUCOES = fs.readFileSync(path.join(__dirname, '../investigador/instrucoes.md'), 'utf8');

// Trecho entre "## Mapa do sistema" e o próximo título de mesmo nível.
function secaoMapa(texto) {
  const inicio = texto.indexOf('## Mapa do sistema');
  assert.notEqual(inicio, -1, 'instrucoes.md precisa da seção "Mapa do sistema"');
  const fim = texto.indexOf('\n## ', inicio + 1);
  return texto.slice(inicio, fim === -1 ? undefined : fim);
}

test('todo caminho de arquivo citado no Mapa do sistema existe no repositório', () => {
  // Se a reorganização de docs mover um arquivo, este teste aponta a referência a atualizar.
  const citados = [...secaoMapa(INSTRUCOES).matchAll(/`([\w./-]+\.(?:md|js|cjs))`/g)].map((m) => m[1]);
  assert.ok(citados.length >= 10, `esperava ao menos 10 caminhos citados, achei ${citados.length}`);
  const faltando = citados.filter((rel) => !fs.existsSync(path.join(RAIZ, rel)));
  assert.deepEqual(faltando, []);
});

test('o Mapa usa os campos que a ficha do tenant realmente tem', () => {
  const mapa = secaoMapa(INSTRUCOES);
  for (const campo of ['ficha.slug', 'ficha.ext', 'ficha.documentos', 'ficha.simulavel']) {
    assert.ok(mapa.includes(campo), `Mapa do sistema não cita ${campo}`);
  }
});
