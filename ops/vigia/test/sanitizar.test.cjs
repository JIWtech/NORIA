'use strict';
// Testes do helper único de sanitização de segredos (R1-C).

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ocultarSegredos,
  coletarSegredos,
} = require('../lib/sanitizar.cjs');

test('ocultarSegredos substitui segredos de qualquer Iterable<string> do maior para o menor', () => {
  function* gerarSegredos() {
    yield 'tok-1234';
    yield 'tok-1234-completo';
  }

  const entrada = 'Falha com tok-1234-completo e depois tok-1234 no mesmo log';
  assert.equal(
    ocultarSegredos(entrada, gerarSegredos()),
    'Falha com [OCULTO] e depois [OCULTO] no mesmo log',
  );

  const viaSet = ocultarSegredos('valor=chave-secreta-99', new Set(['chave-secreta-99']));
  assert.equal(viaSet, 'valor=[OCULTO]');
});

test('ocultarSegredos protege segredos curtos por fronteira e ignora entradas vazias ou nulas', () => {
  const saida = ocultarSegredos('codigo abc e palavra abcdef e fim abc.', ['abc', '', '   ', null]);
  assert.equal(saida, 'codigo [OCULTO] e palavra abcdef e fim [OCULTO].');

  assert.equal(ocultarSegredos(null, ['segredo']), '');
  assert.equal(ocultarSegredos(undefined, ['segredo']), '');
  assert.equal(ocultarSegredos('texto limpo'), 'texto limpo');
});

test('ocultarSegredos oculta padrões inline de segredos, Bearer e credenciais em URL sem corromper [OCULTO]', () => {
  const segredo = 'sk-segredo-inline-999';
  const entrada = [
    `GEMINI_API_KEY=${segredo}`,
    'X-N8N-API-KEY: n8n_chave_abc',
    '"api_token": "tok_json_123"',
    'Authorization: Bearer jwt-secreto-xyz',
    'https://admin:senha123@n8n.interno.local/api',
  ].join(' | ');

  const saida = ocultarSegredos(entrada, [segredo]);
  assert.equal(saida.includes(segredo), false);
  assert.equal(saida.includes('n8n_chave_abc'), false);
  assert.equal(saida.includes('tok_json_123'), false);
  assert.equal(saida.includes('jwt-secreto-xyz'), false);
  assert.equal(saida.includes('senha123'), false);
  assert.match(saida, /GEMINI_API_KEY=\[OCULTO\]/);
  assert.match(saida, /X-N8N-API-KEY: \[OCULTO\]/);
  assert.match(saida, /"api_token": "\[OCULTO\]"/);
  assert.match(saida, /Bearer \[OCULTO\]/);
  assert.match(saida, /https:\/\/admin:\[OCULTO\]@n8n\.interno\.local\/api/);
  assert.equal(saida.includes('[OCULTO]]'), false);

  // Idempotência: passar novamente não altera o texto já sanitizado.
  assert.equal(ocultarSegredos(saida, [segredo]), saida);
});

test('coletarSegredos extrai chaves sensíveis aninhadas, Bearer e tolera referências circulares', () => {
  const objeto = {
    tenant: 'nb-bronze',
    GEMINI_API_KEY: '  chave-gemini-1  ',
    headers: {
      Authorization: 'Bearer tok-bearer-2',
      'x-webhook-secret': 'segredo-hook-3',
    },
    lista: [
      { dbPassword: 'senha-banco-4' },
      { tokens: ['tok-lista-5', ''] },
    ],
  };
  objeto.auto = objeto;

  const segredos = coletarSegredos(objeto);
  assert.ok(segredos instanceof Set);
  assert.equal(segredos.has('chave-gemini-1'), true);
  assert.equal(segredos.has('Bearer tok-bearer-2'), true);
  assert.equal(segredos.has('tok-bearer-2'), true);
  assert.equal(segredos.has('segredo-hook-3'), true);
  assert.equal(segredos.has('senha-banco-4'), true);
  assert.equal(segredos.has('tok-lista-5'), true);
  assert.equal(segredos.has('nb-bronze'), false);

  assert.equal(coletarSegredos(null).size, 0);
  assert.equal(coletarSegredos('texto').size, 0);
});
