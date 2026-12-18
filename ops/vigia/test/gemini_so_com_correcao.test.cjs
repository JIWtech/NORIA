'use strict';
// O Gemini real do investigador só roda quando há correção do Claude para validar. A reprodução do erro e os casos sem
// correção (sem_acao, decisao_negocio, precisa_humano) não gastam o Gemini (18/12/2026: crédito esgotado sem explicação).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const INSTRUCOES = fs.readFileSync(path.join(__dirname, '../investigador/instrucoes.md'), 'utf8').replace(/\r\n/g, '\n');

function passo(numero) {
  const inicio = INSTRUCOES.indexOf('\n' + numero + '. **');
  assert.notEqual(inicio, -1, 'passo ' + numero + ' ausente');
  const fim = INSTRUCOES.indexOf('\n' + (numero + 1) + '. **', inicio + 1);
  return INSTRUCOES.slice(inicio, fim === -1 ? undefined : fim);
}

test('reprodução (passo 2) usa o modo seco e não chama o Gemini real', () => {
  const texto = passo(2);
  assert.match(texto, /SIM_SECO=1/);
  assert.match(texto, /sem (?:chamar )?o Gemini|sem Gemini/i);
});

test('o Gemini real (passo 7) só roda com correção feita', () => {
  const texto = passo(7);
  assert.match(texto, /só (?:rode|execute)[^\n]*correção|somente[^\n]*correção/i);
  assert.match(texto, /nao_rodado/);
});

test('há regra explícita: sem correção, nenhuma rodada com o Gemini real', () => {
  assert.match(INSTRUCOES, /Gemini real só com correção/);
  assert.match(INSTRUCOES, /sem_acao[^\n]*nao_rodado|nao_rodado[^\n]*sem_acao/);
});
