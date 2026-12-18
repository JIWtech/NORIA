'use strict';

// O pacote do caso leva os horários já em Brasília: com só o ISO em UTC, o investigador
// contou 21h56 de 17/12 como "18/12 por volta das 21h56".

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { horaBrasilia, horariosDoGrupo } = require('../lib/hora_brasilia.cjs');

describe('horário de Brasília no pacote do caso', () => {
  test('converte o instante UTC para a data e a hora de Brasília', () => {
    assert.equal(horaBrasilia(new Date('2026-12-18T00:56:00.000Z')), '17/12/2026 21:56');
    assert.equal(horaBrasilia('2026-12-18T11:37:24.000Z'), '18/12/2026 08:37');
  });

  test('valor ausente ou inválido vira null', () => {
    assert.equal(horaBrasilia(null), null);
    assert.equal(horaBrasilia('não é data'), null);
  });

  test('o grupo ganha o último horário e o de cada exemplo em Brasília, sem perder o resto', () => {
    const grupo = {
      ultimo: new Date('2026-12-18T00:56:00.000Z'),
      exemplos: [{ origem: 'n8n', quando: new Date('2026-12-18T00:55:00.000Z'), detalhe: { node: 'HTTP' } }],
    };
    const resultado = horariosDoGrupo(grupo);
    assert.equal(resultado.ultimoBrasilia, '17/12/2026 21:56');
    assert.equal(resultado.exemplos[0].quandoBrasilia, '17/12/2026 21:55');
    assert.deepEqual(resultado.exemplos[0].detalhe, { node: 'HTTP' });
    assert.equal(grupo.exemplos[0].quandoBrasilia, undefined, 'não altera o grupo original');
  });

  test('o pacote montado pelo vigia e as instruções usam o horário de Brasília', () => {
    const vigia = fs.readFileSync(path.join(__dirname, '..', 'vigia.cjs'), 'utf8');
    assert.match(vigia, /horariosDoGrupo\(grupo\)/);
    const instrucoes = fs.readFileSync(path.join(__dirname, '..', 'investigador', 'instrucoes.md'), 'utf8');
    assert.match(instrucoes, /ultimoBrasilia/);
    assert.match(instrucoes, /quandoBrasilia/);
  });
});
