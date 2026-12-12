'use strict';
// Testes do estado local e dos códigos de aprovação do vigia (Tarefa 2 + R1-A).
// Todo acesso a disco usa diretório temporário isolado ou dublê de fs; nada toca produção.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const estadoModulo = require('../lib/estado.cjs');
const {
  carregarEstado,
  salvarEstado,
  atualizarEstado,
  avaliarAssinatura,
  confirmarInvestigada,
  criarCorrecao,
  decidirCorrecao,
  concluirPublicacao,
  marcarDesatualizadas,
  substituirDesatualizada,
  registrarCusto,
  custoDoDia,
  gerarCodigo,
} = estadoModulo;

const criarDirTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'noria-vigia-estado-'));
const HORA_MS = 60 * 60 * 1000;
const BASE_DATA = new Date('2026-12-11T12:00:00.000Z');
const somarMs = (data, ms) => new Date(data.getTime() + ms);
const SHA_TESTE = 'c'.repeat(40);

test('carregarEstado devolve estado inicial quando o arquivo não existe', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'estado.json');
  assert.deepEqual(carregarEstado(arquivo), {
    pontoControle: null,
    assinaturas: {},
    correcoes: [],
    conversas: {},
    mensagensRobo: {},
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

  fs.writeFileSync(
    arquivo,
    JSON.stringify({ pontoControle: null, assinaturas: {}, correcoes: [], custosPorDia: [] }),
    'utf8',
  );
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
  assert.deepEqual(carregarEstado(arquivo), { ...estado, conversas: {}, mensagensRobo: {} });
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

test('avaliarAssinatura soma ocorrências sem marcar vistaEm até confirmarInvestigada', () => {
  assert.equal(estadoModulo.registrarAssinatura, undefined);
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };

  // Primeira avaliação: nova, sem marcar vistaEm.
  const primeira = avaliarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    ocorrencias: 2,
    agora: BASE_DATA,
  });
  assert.deepEqual(primeira, { nova: true });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].vistaEm, null);
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].ocorrencias, 2);

  // Sem confirmarInvestigada, continua nova e soma ocorrências.
  const pendente = avaliarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    ocorrencias: 3,
    agora: somarMs(BASE_DATA, HORA_MS),
  });
  assert.deepEqual(pendente, { nova: true });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].vistaEm, null);
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].ocorrencias, 5);

  // Após confirmarInvestigada, entra na janela de 24 h.
  const confirmadaEm = somarMs(BASE_DATA, HORA_MS);
  confirmarInvestigada(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    agora: confirmadaEm,
  });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].vistaEm, confirmadaEm.toISOString());

  // Dentro de 24 h de vistaEm: não é nova, apenas soma ocorrências.
  const repetida = avaliarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    ocorrencias: 4,
    agora: somarMs(confirmadaEm, 23 * HORA_MS),
  });
  assert.deepEqual(repetida, { nova: false });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].ocorrencias, 9);

  // Outro tenant com a mesma string de assinatura continua isolado.
  const outroTenant = avaliarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'ic_salon',
    ocorrencias: 1,
    agora: somarMs(confirmadaEm, 23 * HORA_MS),
  });
  assert.deepEqual(outroTenant, { nova: true });

  // Após 24 h da investigação: volta a ser nova, limpa vistaEm e reinicia contagem.
  const apos24h = avaliarAssinatura(estado, {
    assinatura: 'nb_bronze:contingencia',
    tenant: 'nb_bronze',
    ocorrencias: 1,
    agora: somarMs(confirmadaEm, 24 * HORA_MS),
  });
  assert.deepEqual(apos24h, { nova: true });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].vistaEm, null);
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:contingencia'].ocorrencias, 1);
});

test('confirmarInvestigada registra vistaEm mesmo sem avaliação prévia', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  confirmarInvestigada(estado, {
    tenant: 'nb_bronze',
    assinatura: 'nb_bronze:erro_novo',
    agora: BASE_DATA,
  });

  const avaliacao = avaliarAssinatura(estado, {
    tenant: 'nb_bronze',
    assinatura: 'nb_bronze:erro_novo',
    ocorrencias: 2,
    agora: somarMs(BASE_DATA, HORA_MS),
  });
  assert.deepEqual(avaliacao, { nova: false });
  assert.equal(estado.assinaturas['nb_bronze::nb_bronze:erro_novo'].ocorrencias, 2);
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
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'ic_salon',
    branch: 'vigia/BBBB',
    base: 'def',
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'ic_salon',
    branch: 'vigia/BBBB',
    base: 'def',
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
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
    commit: SHA_TESTE,
    workflows: ['core-servicos', 'ext-nb'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'ic_salon',
    branch: 'vigia/BBBB',
    base: 'def',
    commit: SHA_TESTE,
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
  const base = { assinatura: 'a', tenant: 'noria', branch: 'vigia/X', base: 'abc', commit: SHA_TESTE, workflows: ['core'] };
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

test('decidirCorrecao recusa publicar com fora_de_ordem enquanto houver correção aprovada sem conclusão', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/AAAA',
    base: 'abc',
    commit: SHA_TESTE,
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });
  criarCorrecao(estado, {
    assinatura: 'b',
    tenant: 'ic_salon',
    branch: 'vigia/BBBB',
    base: 'def',
    commit: SHA_TESTE,
    workflows: ['wf-2'],
    agora: somarMs(BASE_DATA, 1000),
    gerarCodigo: () => 'BBBB',
  });

  const aprovada = decidirCorrecao(estado, { codigo: 'AAAA', acao: 'publicar', agora: somarMs(BASE_DATA, HORA_MS) });
  assert.equal(aprovada.ok, true);
  assert.equal(aprovada.correcao.status, 'aprovada');

  const bloqueada = decidirCorrecao(estado, { codigo: 'BBBB', acao: 'publicar', agora: somarMs(BASE_DATA, HORA_MS) });
  assert.equal(bloqueada.ok, false);
  assert.equal(bloqueada.motivo, 'fora_de_ordem');
  assert.equal(estado.correcoes[1].status, 'pendente');

  // Após concluir a aprovada, a próxima pendente pode ser publicada.
  concluirPublicacao(estado, { codigo: 'AAAA', ok: true, agora: somarMs(BASE_DATA, HORA_MS) });
  const liberada = decidirCorrecao(estado, { codigo: 'BBBB', acao: 'publicar', agora: somarMs(BASE_DATA, HORA_MS) });
  assert.equal(liberada.ok, true);
  assert.equal(liberada.correcao.status, 'aprovada');
});

test('substituirDesatualizada marca correção como substituida e impede reuso do código antigo', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/AAAA',
    base: 'abc',
    commit: SHA_TESTE,
    workflows: ['wf-1'],
    agora: BASE_DATA,
    gerarCodigo: () => 'AAAA',
  });

  // Ainda pendente: não pode ser substituída.
  assert.throws(
    () => substituirDesatualizada(estado, { codigoAntigo: 'AAAA', codigoNovo: 'BBBB' }),
    /não está desatualizada/i,
  );

  marcarDesatualizadas(estado, ['wf-1']);
  criarCorrecao(estado, {
    assinatura: 'a',
    tenant: 'nb_bronze',
    branch: 'vigia/BBBB',
    base: 'def',
    commit: SHA_TESTE,
    workflows: ['wf-1'],
    agora: somarMs(BASE_DATA, HORA_MS),
    gerarCodigo: () => 'BBBB',
  });

  const substituida = substituirDesatualizada(estado, { codigoAntigo: 'aaaa', codigoNovo: 'bbbb' });
  assert.equal(substituida.status, 'substituida');
  assert.equal(substituida.substituidaPor, 'BBBB');

  const tentativa = decidirCorrecao(estado, { codigo: 'AAAA', acao: 'publicar', agora: somarMs(BASE_DATA, 2 * HORA_MS) });
  assert.equal(tentativa.ok, false);
  assert.equal(tentativa.motivo, 'desatualizado');

  // Já substituída: não pode ser substituída de novo.
  assert.throws(
    () => substituirDesatualizada(estado, { codigoAntigo: 'AAAA', codigoNovo: 'CCCC' }),
    /não está desatualizada/i,
  );
});

test('registrarCusto e custoDoDia acumulam gastos por dia em UTC', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  assert.equal(custoDoDia(estado, BASE_DATA), 0);

  const t1 = new Date('2026-12-11T12:00:00.000Z');
  const t2 = new Date('2026-12-11T23:59:59.000Z');
  // 22:00 em -03:00 já é 01:00 do dia 12 em UTC.
  const diaSeguinteUtc = new Date('2026-12-11T22:00:00-03:00');

  assert.equal(registrarCusto(estado, { usd: 0.1, agora: t1 }), 0.1);
  assert.equal(registrarCusto(estado, { usd: 0.2, agora: t2 }), 0.3);
  assert.equal(custoDoDia(estado, t1), 0.3);
  assert.equal(custoDoDia(estado, diaSeguinteUtc), 0);

  assert.equal(registrarCusto(estado, { usd: 1.5, agora: diaSeguinteUtc }), 1.5);
  assert.equal(custoDoDia(estado, t1), 0.3);
  assert.equal(custoDoDia(estado, diaSeguinteUtc), 1.5);

  assert.throws(() => registrarCusto(estado, { usd: -1, agora: t1 }), TypeError);
  assert.throws(() => registrarCusto(estado, { usd: Number.NaN, agora: t1 }), TypeError);
});

test('atualizarEstado lê, muta, grava sob trava O_EXCL e libera a trava ao terminar', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'estado.json');
  const travaArquivo = path.join(dir, 'estado.lock');

  const retorno = atualizarEstado(
    arquivo,
    (estado) => {
      assert.equal(fs.existsSync(travaArquivo), true);
      estado.pontoControle = '2026-12-11T12:00:00.000Z';
      registrarCusto(estado, { usd: 1.25, agora: BASE_DATA });
      return 'ok';
    },
    { travaArquivo },
  );

  assert.equal(retorno, 'ok');
  assert.equal(fs.existsSync(travaArquivo), false);
  const salvo = carregarEstado(arquivo);
  assert.equal(salvo.pontoControle, '2026-12-11T12:00:00.000Z');
  assert.equal(custoDoDia(salvo, BASE_DATA), 1.25);

  // Confirma abertura exclusiva (wx) e liberação via dublê de fs.
  const arquivos = new Map();
  const operacoes = [];
  const fsDuble = {
    mkdirSync: () => {},
    readFileSync: (alvo) => {
      if (!arquivos.has(alvo)) {
        const erro = new Error('ENOENT');
        erro.code = 'ENOENT';
        throw erro;
      }
      return arquivos.get(alvo);
    },
    writeFileSync: (alvo, conteudo, opts) => {
      operacoes.push(['write', alvo, opts]);
      if (opts && typeof opts === 'object' && opts.flag === 'wx' && arquivos.has(alvo)) {
        const erro = new Error('EEXIST');
        erro.code = 'EEXIST';
        throw erro;
      }
      arquivos.set(alvo, conteudo);
    },
    renameSync: (origem, destino) => {
      arquivos.set(destino, arquivos.get(origem));
      arquivos.delete(origem);
    },
    unlinkSync: (alvo) => {
      operacoes.push(['unlink', alvo]);
      arquivos.delete(alvo);
    },
  };

  atualizarEstado(
    '/tmp/vigia/estado.json',
    (estado) => {
      estado.pontoControle = '2026-12-11T13:00:00.000Z';
    },
    { travaArquivo: '/tmp/vigia/estado.lock', fsImpl: fsDuble, pid: 4321 },
  );

  assert.equal(operacoes[0][0], 'write');
  assert.equal(operacoes[0][1], '/tmp/vigia/estado.lock');
  assert.deepEqual(operacoes[0][2], { flag: 'wx', encoding: 'utf8' });
  assert.equal(operacoes[operacoes.length - 1][0], 'unlink');
  assert.equal(operacoes[operacoes.length - 1][1], '/tmp/vigia/estado.lock');
  assert.equal(arquivos.has('/tmp/vigia/estado.lock'), false);
});

test('atualizarEstado retoma trava deixada por processo morto', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'estado.json');
  const travaArquivo = path.join(dir, 'estado.lock');
  fs.writeFileSync(travaArquivo, '999999\n', 'utf8');

  const pidsConsultados = [];
  atualizarEstado(
    arquivo,
    (estado) => {
      estado.pontoControle = '2026-12-11T14:00:00.000Z';
    },
    {
      travaArquivo,
      processoVivo: (pid) => {
        pidsConsultados.push(pid);
        return false;
      },
    },
  );

  assert.deepEqual(pidsConsultados, [999999]);
  assert.equal(fs.existsSync(travaArquivo), false);
  assert.equal(carregarEstado(arquivo).pontoControle, '2026-12-11T14:00:00.000Z');
});

test('atualizarEstado falha quando outro processo vivo mantém a trava ativa', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'estado.json');
  const travaArquivo = path.join(dir, 'estado.lock');
  fs.writeFileSync(travaArquivo, '12345\n', 'utf8');

  let esperas = 0;
  assert.throws(
    () =>
      atualizarEstado(
        arquivo,
        (estado) => {
          estado.pontoControle = 'nao-deve-gravar';
        },
        {
          travaArquivo,
          processoVivo: () => true,
          maxTentativas: 3,
          atrasoMs: 5,
          esperar: () => {
            esperas += 1;
          },
        },
      ),
    /trava do estado local/i,
  );

  assert.equal(esperas, 2);
  assert.equal(fs.existsSync(travaArquivo), true);
  assert.equal(fs.existsSync(arquivo), false);
});

test('atualizarEstado libera a trava e não salva estado quando a função lança erro', () => {
  const dir = criarDirTemp();
  const arquivo = path.join(dir, 'estado.json');
  const travaArquivo = path.join(dir, 'estado.lock');
  salvarEstado(arquivo, { pontoControle: 'inicial', assinaturas: {}, correcoes: [] });

  assert.throws(
    () =>
      atualizarEstado(
        arquivo,
        (estado) => {
          estado.pontoControle = 'alterado';
          throw new Error('falha intencional');
        },
        { travaArquivo },
      ),
    /falha intencional/,
  );

  assert.equal(fs.existsSync(travaArquivo), false);
  assert.equal(carregarEstado(arquivo).pontoControle, 'inicial');
});

test('substituirDesatualizada aceita codigoNovo null e encerra como substituida com substituidaPor null (R2-A item 3)', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  criarCorrecao(estado, {
    assinatura: 'nb_bronze:erro_resolvido',
    tenant: 'nb_bronze',
    branch: 'vigia/20261210-1000-1',
    base: 'abc1234',
    commit: SHA_TESTE,
    workflows: ['wf_core'],
    agora: BASE_DATA,
    gerarCodigo: () => 'OLD9',
  });
  marcarDesatualizadas(estado, ['wf_core']);

  // String vazia continua inválida.
  assert.throws(
    () => substituirDesatualizada(estado, { codigoAntigo: 'OLD9', codigoNovo: '   ' }),
    /inválido|obrigatório/i,
  );

  // null encerra sem substituto.
  const encerrada = substituirDesatualizada(estado, { codigoAntigo: 'OLD9', codigoNovo: null });
  assert.equal(encerrada.status, 'substituida');
  assert.equal(encerrada.substituidaPor, null);

  const tentativa = decidirCorrecao(estado, {
    codigo: 'OLD9',
    acao: 'publicar',
    agora: somarMs(BASE_DATA, HORA_MS),
  });
  assert.equal(tentativa.ok, false);
  assert.equal(tentativa.motivo, 'desatualizado');
});

test('avaliarAssinatura persiste exemplos enquanto vistaEm é null e listarAssinaturasPendentes devolve fila FIFO (R2-A item 5)', () => {
  const estado = { pontoControle: null, assinaturas: {}, correcoes: [] };
  const exemplo1 = { origem: 'evento', tenant: 'nb_bronze', detalhe: { ai_error: 'erro_1' } };
  const exemplo2 = { origem: 'evento', tenant: 'nb_bronze', detalhe: { ai_error: 'erro_2' } };
  const exemplo3 = { origem: 'evento', tenant: 'nb_bronze', detalhe: { ai_error: 'erro_3' } };
  const exemplo4 = { origem: 'evento', tenant: 'nb_bronze', detalhe: { ai_error: 'erro_4' } };

  avaliarAssinatura(estado, {
    tenant: 'nb_bronze',
    assinatura: 'nb_bronze:primeiro',
    ocorrencias: 2,
    exemplos: [exemplo1, exemplo2],
    ultimo: BASE_DATA,
    agora: BASE_DATA,
  });

  avaliarAssinatura(estado, {
    tenant: 'arte_bronze',
    assinatura: 'arte_bronze:segundo',
    ocorrencias: 1,
    exemplos: [{ origem: 'fila', tenant: 'arte_bronze', detalhe: { phase: 'review' } }],
    ultimo: somarMs(BASE_DATA, 60 * 1000),
    agora: somarMs(BASE_DATA, 60 * 1000),
  });

  // Nova ocorrência da primeira assinatura acumula exemplos até o limite de 3 sem alterar ordem FIFO.
  avaliarAssinatura(estado, {
    tenant: 'nb_bronze',
    assinatura: 'nb_bronze:primeiro',
    ocorrencias: 2,
    exemplos: [exemplo3, exemplo4],
    ultimo: somarMs(BASE_DATA, 120 * 1000),
    agora: somarMs(BASE_DATA, 120 * 1000),
  });

  const pendentes = estadoModulo.listarAssinaturasPendentes(estado);
  assert.equal(pendentes.length, 2);
  assert.equal(pendentes[0].assinatura, 'nb_bronze:primeiro');
  assert.equal(pendentes[0].ocorrencias, 4);
  assert.equal(pendentes[0].exemplos.length, 3);
  assert.equal(pendentes[1].assinatura, 'arte_bronze:segundo');
  assert.equal(pendentes[1].exemplos.length, 1);

  // Confirmar a primeira remove-a da fila de pendentes e limpa os exemplos guardados.
  confirmarInvestigada(estado, {
    tenant: 'nb_bronze',
    assinatura: 'nb_bronze:primeiro',
    agora: somarMs(BASE_DATA, 180 * 1000),
  });
  assert.deepEqual(estado.assinaturas['nb_bronze::nb_bronze:primeiro'].exemplos, []);

  const restantes = estadoModulo.listarAssinaturasPendentes(estado);
  assert.equal(restantes.length, 1);
  assert.equal(restantes[0].assinatura, 'arte_bronze:segundo');
});
