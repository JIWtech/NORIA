'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarLimitesClaude } = require('../lib/limites_claude.cjs');

const tique = () => new Promise((resolve) => setImmediate(resolve));

test('terceiro adquirir espera até um liberar', async () => {
  const limites = criarLimitesClaude({ maxProcessos: 2, tetoDiaUsd: 20, lerCustoDoDia: () => 0 });
  const l1 = await limites.adquirir('normal');
  await limites.adquirir('normal');
  assert.equal(limites.ocupados(), 2);

  let terceiro = false;
  const p3 = limites.adquirir('normal').then((liberar) => { terceiro = true; return liberar; });
  await tique();
  assert.equal(terceiro, false);

  l1();
  await p3;
  assert.equal(terceiro, true);
  assert.equal(limites.ocupados(), 2);
});

test('liberar duas vezes não abre vaga a mais', async () => {
  const limites = criarLimitesClaude({ maxProcessos: 1, tetoDiaUsd: 20, lerCustoDoDia: () => 0 });
  const l1 = await limites.adquirir('normal');
  l1();
  l1();
  assert.equal(limites.ocupados(), 0);
  await limites.adquirir('normal');
  let segundo = false;
  limites.adquirir('normal').then(() => { segundo = true; });
  await tique();
  assert.equal(segundo, false);
});

test('alta prioridade passa na frente de normal na fila', async () => {
  const limites = criarLimitesClaude({ maxProcessos: 1, tetoDiaUsd: 20, lerCustoDoDia: () => 0 });
  const l1 = await limites.adquirir('normal');
  const ordem = [];
  const pNormal = limites.adquirir('normal').then((l) => { ordem.push('normal'); return l; });
  const pAlta = limites.adquirir('alta').then((l) => { ordem.push('alta'); return l; });

  l1();
  const lAlta = await pAlta;
  assert.deepEqual(ordem, ['alta']);
  lAlta();
  await pNormal;
  assert.deepEqual(ordem, ['alta', 'normal']);
});

test('recusa diz se o saldo só está ocupado por outra chamada ou se acabou de verdade', () => {
  const limites = criarLimitesClaude({ maxProcessos: 2, tetoDiaUsd: 5, lerCustoDoDia: () => 1 });
  limites.reservar(3);
  assert.deepEqual(limites.reservar(2), { ok: false, temporario: true });
  assert.deepEqual(limites.reservar(4.5), { ok: false, temporario: false });
});

test('reservas somadas não passam do teto', () => {
  const limites = criarLimitesClaude({ maxProcessos: 2, tetoDiaUsd: 5, lerCustoDoDia: () => 3 });
  const r1 = limites.reservar(1);
  assert.equal(r1.ok, true);
  assert.equal(limites.reservar(1.5).ok, false);
  assert.equal(limites.reservar(1).ok, true);
  assert.equal(limites.reservar(0.01).ok, false);
});

test('cancelar e confirmar liberam a reserva uma vez só', () => {
  const limites = criarLimitesClaude({ maxProcessos: 2, tetoDiaUsd: 5, lerCustoDoDia: () => 3 });
  const r1 = limites.reservar(2);
  assert.equal(limites.reservar(1).ok, false);
  r1.cancelar();
  r1.cancelar();
  const r2 = limites.reservar(2);
  assert.equal(r2.ok, true);
  r2.confirmar(0.4);
  assert.equal(limites.reservado(), 0);
});

test('margem multiplica o valor reservado, porque o claude pode passar do teto da chamada', () => {
  const limites = criarLimitesClaude({ maxProcessos: 2, tetoDiaUsd: 5, lerCustoDoDia: () => 1, margem: 2 });
  assert.equal(limites.margem, 2);
  const r1 = limites.reservar(1);
  assert.equal(r1.ok, true);
  assert.equal(limites.reservado(), 2);
  assert.equal(limites.reservar(1.5).ok, false);
  r1.cancelar();
  assert.equal(limites.reservado(), 0);
  assert.throws(() => criarLimitesClaude({ tetoDiaUsd: 5, lerCustoDoDia: () => 0, margem: 0.5 }), /margem/);
});

test('valor de reserva inválido é recusado', () => {
  const limites = criarLimitesClaude({ maxProcessos: 2, tetoDiaUsd: 5, lerCustoDoDia: () => 0 });
  assert.throws(() => limites.reservar(-1), /usd/);
  assert.throws(() => limites.reservar(Number.NaN), /usd/);
});
