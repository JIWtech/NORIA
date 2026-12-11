'use strict';
// Testes do estado local e dos códigos de aprovação do vigia (Tarefa 2).
// Todo acesso a disco usa diretório temporário isolado ou dublê de fs; nada toca produção.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  carregarEstado,
  salvarEstado,
  registrarAssinatura,
  criarCorrecao,
  decidirCorrecao,
  concluirPublicacao,
  marcarDesatualizadas,
  gerarCodigo,
} = require('../lib/estado.cjs');

const criarDirTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'noria-vigia-estado-'));
const HORA_MS = 60 * 60 * 1000;
const BASE_DATA = new Date('2026-12-11T12:00:00.000Z');
const somarMs = (data, ms) => new Date(data.getTime() + ms);

test('carregarEstado devolve estado inicial quando o arquivo não existe', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'estado.json');
  assert.deepEqual(carregarEstado(arquivo), {
    pontoControle: null,
    assinaturas: {},
    correcoes: [],
  });
});

test('carregarEstado lança erro claro quando o arquivo está corrompido', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'estado.json');

  fs.writeFileSync(arquivo, '{json quebrado', 'utf8');
  assert.throws(() => carregarEstado(arquivo), /estado local corrompido/i);

  fs.writeFileSync(arquivo, '[]', 'utf8');
  assert.throws(() => carregarEstado(arquivo), /estado local inválido/i);

  fs.writeFileSync(arquivo, JSON.stringify({ pontoControle: null, assinaturas: null, correcoes: [] }), 'utf8');
  assert.throws(() => carregarEstado(arquivo), /estado local inválido/i);
});

test('salvarEstado grava de forma atômica (temporário + rename) e carregarEstado recupera o estado', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'sub', 'estado.json');
  const estado = {
    pontoControle: '2026-12-11T12:00:00.000Z',
    assinaturas: { 'nb_bronze::erro_x': { assinatura: 'erro_x', tenant: 'nb_bronze', ocorrencias: 2, vistaEm: '2026-12-11T12:00:00.000Z', ultimaEm: '2026-12-11T12:00:00.000Z' } },
    correcoes: [],
  };

  salvarEstado(arquivo, estado);
  assert.deepEqual(carregarEstado(arquivo), estado);
  // Nenhum arquivo temporário deve sobrar no diretório.
  assert.deepEqual(fs.readdirSync(path.dirname(arquivo)), ['estado.json']);

  // Confirma gravação atômica usando dublê de fs.
  const operacoes = [];
  const fsDuble = {
    mkdirSync: (alvo, opts) => operacoes.push(['mkdir', alvo, opts]),
    writeFileSync: (alvo, conteudo, enc) => operacoes.push(['write', alvo, conteudo, enc]),
    renameSync: (origem, destino) => operacoes.push(['rename', origem, destino]),
    unlinkSync: () => {},
  };
  salvarEstado('/tmp/vigia/estado.json', estado, { fsImpl: fsDuble });
  assert.equal(operacoes[0][0], 'mkdir');
  assert.equal(operacoes[1][0], 'write');
  assert.equal(operacoes[2][0], 'rename');
  assert.notEqual(operacoes[1][1], '/tmp/vigia/estado.json');
  assert.equal(operacoes[2][1], operacoes[1][1]);
  assert.equal(operacoes[2][2], '/tmp/vigia/estado.json');
});

test('gerarCodigo gera 4 caracteres em [A-Z2-9] sem repetir códigos existentes', () => {
  const existentes = new Set();
  for (let i = 0; i < 40; i += 1) {
    const codigo = gerarCodigo(existentes);
    assert.match(codigo, /^[A-Z2-9]{4}$/);
    assert.equal(existentes.has(codigo), false);
    existentes.add(codigo);
  }
});

test('registrarAssinatura marca como nova na primeira vez, soma em 24 h e renova após 24 h', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };

  const primeira = registrarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    ocorrencias: 2,
    agora: BASE_DATA,
  });
  assert.deepEqual(primeira, { nova: true });

  // Dentro de 24 h: não é nova, apenas soma ocorrências.
  const repetida = registrarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    ocorrencias: 3,
    agora: somarMs(BASE_DATA, 23 * HORA_MS),
  });
  assert.deepEqual(repetida, { nova: false });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].ocorrencias, 5);

  // Outro tenant com a mesma string de assinatura continua isolado.
  const outroTenant = registrarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'ic_salon',
    ocorrencias: 1,
    agora: somarMs(BASE_DATA, 23 * HORA_MS),
  });
  assert.deepEqual(outroTenant, { nova: true });

  // Após 24 h da primeira investigação: volta a ser nova e reinicia contagem.
  const apos24h = registrarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    ocorrencias: 1,
    agora: somarMs(BASE_DATA, 24 * HORA_MS),
  });
  assert.deepEqual(apos24h, { nova: true });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].ocorrencias, 1);
});

test('criarCorrecao cria correção pendente com campos esperados e evita código repetido', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  let recebidos = null;
  const workflows = ['core-servicos'];

  const correcao = criarCorrecao(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    branch: 'vigia/F7K2',
    base: 'abc1234',
    workflows,
    agora: BASE_DATA,
    gerarCodigo: (existentes) => {
      recebidos = new Set(existentes);
      return 'F7K2';
    },
  });

  workflows.push('mutacao-externa');
  assert.deepEqual(recebidos, new Set());
  assert.deepEqual(correcao, {
    codigo: 'F7K2',
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    branch: 'vigia/F7K2',
    base: 'abc1234',
    workflows: ['core-servicos'],
    criadaEm: BASE_DATA.toISOString(),
    status: 'pendente',
  });
  assert.equal(estado.correcoes.length, 1);

  // Segunda criação recebe o código já existente no Set.
  criarCorrecao(estado, {
    assinatura: 'ic_salon:erro',
    tenant: 'ic_salon',
    branch: 'vigia/K9M3',
    base: 'def5678',
    workflows: ['ext-ic-salon'],
    agora: somarMs(BASE_DATA, 1000),
    gerarCodigo: (existentes) => {
      recebidos = new Set(existentes);
      return 'K9M3';
    },
  });
  assert.deepEqual(recebidos, new Set(['F7K2']));
});

test('decidirCorrecao publica a pendente mais antiga e recusa código inexistente', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/F7K2',
    base: 'abc',
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'F7K2',
  });

  const inexistente = decidirCorrecao(estado, {
    codigo: 'ZZZZ',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, HORA_MS),
  });
  assert.deepEqual(inexistente, { ok: false, motivo: 'inexistente' });

  // Aceita código sem diferenciar maiúsculas.
  const publicada = decidirCorrecao(estado, {
    codigo: 'f7k2',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, HORA_MS),
  });
  assert.equal(publicada.ok, true);
  assert.equal(publicada.correcao.status, 'aprovada');
});

test('decidirCorrecao recusa código vencido após 24 h', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/F7K2',
    base: 'abc',
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'F7K2',
  });

  const resultado = decidirCorrecao(estado, {
    codigo: 'F7K2',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, 24 * HORA_MS),
  });
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'vencido');
  assert.equal(resultado.correcao.status, 'vencida');
});

test('decidirCorrecao retorna fora_de_ordem ao publicar a segunda pendente com a primeira ainda pendente', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/AAAA',
    base: 'abc',
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'ic_salon',
    branch: 'vigia/BBBB',
    base: 'def',
    workflows: ['wf-2'],
    agora: somarMs(BASE_DATA, HORA_MS),
    gerarCodigo: () => 'BBBB',
  });

  const foraDeOrdem = decidirCorrecao(estado, {
    codigo: 'BBBB',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, 2 * HORA_MS),
  });
  assert.equal(foraDeOrdem.ok, false);
  assert.equal(foraDeOrdem.motivo, 'fora_de_ordem');
  assert.equal(estado.correcoes[1].status, 'pendente');

  // Após recusar a primeira, a segunda pode ser publicada.
  const recusada = decidirCorrecao(estado, {
    codigo: 'AAAA',
    acao: 'recusar',
    agora: somarMs(BASE_DATA, 2 * HORA_MS),
  });
  assert.equal(recusada.ok, true);
  assert.equal(recusada.correcao.status, 'recusada');

  const publicada = decidirCorrecao(estado, {
    codigo: 'BBBB',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, 2 * HORA_MS + 1000),
  });
  assert.equal(publicada.ok, true);
  assert.equal(publicada.correcao.status, 'aprovada');
});

test('decidirCorrecao permite publicar a segunda pendente quando a primeira já venceu', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/AAAA',
    base: 'abc',
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'ic_salon',
    branch: 'vigia/BBBB',
    base: 'def',
    workflows: ['wf-2'],
    agora: somarMs(BASE_DATA, 2 * HORA_MS),
    gerarCodigo: () => 'BBBB',
  });

  // Em +24h30m, AAAA venceu mas BBBB ainda tem 1h30m de validade.
  const resultado = decidirCorrecao(estado, {
    codigo: 'BBBB',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, 24 * HORA_MS + 30 * 60 * 1000),
  });
  assert.equal(resultado.ok, true);
  assert.equal(estado.correcoes[0].status, 'vencida');
  assert.equal(estado.correcoes[1].status, 'aprovada');
});

test('decidirCorrecao retorna usado quando o código é usado duas vezes', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/F7K2',
    base: 'abc',
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'F7K2',
  });

  assert.equal(decidirCorrecao(estado, { codigo: 'F7K2', acao: 'publicar', agora: somarMs(BASE_DATA, HORA_MS) }).ok, true);
  const segunda = decidirCorrecao(estado, { codigo: 'F7K2', acao: 'publicar', agora: somarMs(BASE_DATA, 2 * HORA_MS) });
  assert.equal(segunda.ok, false);
  assert.equal(segunda.motivo, 'usado');

  // Também vale para código já recusado.
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'nb_bronze',
    branch: 'vigia/K9M3',
    base: 'abc',
    workflows: ['wf-2'],
    agora: BASE_DATA,
    gerarCodigo: () => 'K9M3',
  });
  assert.equal(decidirCorrecao(estado, { codigo: 'K9M3', acao: 'recusar', agora: somarMs(BASE_DATA, HORA_MS) }).ok, true);
  const repetirRecusa = decidirCorrecao(estado, { codigo: 'K9M3', acao: 'publicar', agora: somarMs(BASE_DATA, 2 * HORA_MS) });
  assert.equal(repetirRecusa.ok, false);
  assert.equal(repetirRecusa.motivo, 'usado');
});

test('marcarDesatualizadas atualiza pendentes afetadas e decidirCorrecao retorna desatualizado', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/AAAA',
    base: 'abc',
    workflows: ['core-servicos', 'ext-nb'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'ic_salon',
    branch: 'vigia/BBBB',
    base: 'def',
    workflows: ['ext-ic-salon'],
    agora: somarMs(BASE_DATA, 1000),
    gerarCodigo: () => 'BBBB',
  });

  const afetadas = marcarDesatualizadas(estado, ['core-servicos']);
  assert.equal(afetadas.length, 1);
  assert.equal(afetadas[0].codigo, 'AAAA');
  assert.equal(afetadas[0].status, 'desatualizada');
  assert.equal(estado.correcoes[1].status, 'pendente');

  const tentativa = decidirCorrecao(estado, {
    codigo: 'AAAA',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, HORA_MS),
  });
  assert.equal(tentativa.ok, false);
  assert.equal(tentativa.motivo, 'desatualizado');
});

test('publicar só aprova; concluirPublicacao registra publicada ou falhou e o código não vale de novo', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  const base = { assinatura: 'a', tenant: 'noria', branch: 'vigia/X', base: 'abc', workflows: ['core'] };
  criarCorrecao(estado, { ...base, agora: BASE_DATA, gerarCodigo: () => 'AAAA' });
  criarCorrecao(estado, { ...base, agora: somarMs(BASE_DATA, 1000), gerarCodigo: () => 'BBBB' });

  assert.equal(decidirCorrecao(estado, { codigo: 'AAAA', acao: 'publicar', agora: somarMs(BASE_DATA, HORA_MS) }).correcao.status, 'aprovada');
  const falhou = concluirPublicacao(estado, { codigo: 'AAAA', ok: false, etapa: 'apply', agora: somarMs(BASE_DATA, HORA_MS) });
  assert.equal(falhou.status, 'falhou');
  assert.equal(falhou.etapaFalha, 'apply');
  assert.equal(decidirCorrecao(estado, { codigo: 'AAAA', acao: 'publicar', agora: somarMs(BASE_DATA, HORA_MS) }).motivo, 'usado');

  decidirCorrecao(estado, { codigo: 'BBBB', acao: 'publicar', agora: somarMs(BASE_DATA, HORA_MS) });
  assert.equal(concluirPublicacao(estado, { codigo: 'BBBB', ok: true, agora: somarMs(BASE_DATA, HORA_MS) }).status, 'publicada');
  assert.throws(() => concluirPublicacao(estado, { codigo: 'BBBB', ok: true, agora: BASE_DATA }), /não está aprovada/);
});
