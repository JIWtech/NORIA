'use strict';
// Nada do que vai para o grupo pode parecer log: sem termos técnicos, slugs nem erro em inglês.

const test = require('node:test');
const assert = require('node:assert/strict');

const { formatarAviso, TIPOS_AVISO } = require('../lib/avisos.cjs');
const { formatarMensagem } = require('../lib/relatorio.cjs');
const { descreverMomento, nomeDoCliente } = require('../lib/linguagem.cjs');

const AGORA = new Date('2026-12-16T19:36:00.000Z');
const ERRO_TECNICO = "API Error: 529 overloaded_error at spawn claude ENOENT (--json-schema): You've hit your limit";
const REGEX_TECNICO = /\b(json|schema|branch|https?|stack|stderr|null|undefined|nan|worktree|commit|merge|push|rollback|workflows?|timeout|token|api|cli|spawn|enoent|tenant|slug|pipeline|apply|build|check|error|limit|overloaded|etapa|marca|dev)\b/i;
const REGEX_SNAKE = /\b[a-z0-9]+_[a-z0-9_]+\b/i;

const DADOS = {
  codigo: 'F7K2',
  codigos: ['F7K2', 'Q9ZT'],
  tenant: 'arte_bronze',
  autor: '5521994037748',
  detalhe: ERRO_TECNICO,
  branch: 'vigia/20261216-1936-1',
  esperado: 'vigia/20261216-1936-1',
  recebido: 'dev',
  antes: 'wf_core:v10',
  depois: 'wf_core:v11',
  rollback: 'Reativar versão anterior no n8n (wf_core:v10)',
  workflows: ['wf_core'],
  desatualizadas: [{ codigo: 'Q9ZT' }],
  nomes: ['Motor de Salão'],
  gastoUsd: 20,
  tetoUsd: 20,
  volta: '2026-12-17T00:00:00.000Z',
  naFrente: 'Q9ZT',
  agora: AGORA,
};

const VARIACOES = {
  falha_investigador: [
    ...['tempo', 'orcamento', 'json_invalido', 'falha', 'motivo_inventado'].map((motivo) => ({ motivo })),
    { motivo: 'falha', desistiu: true, tentativas: 3 },
    { motivo: 'falha', tenant: null },
  ],
  recusado: ['manual', 'inexistente', 'vencido', 'usado', 'desatualizado', 'fora_de_ordem', 'em_ajuste', 'motivo_inventado']
    .map((motivo) => ({ motivo })).concat({ motivo: 'fora_de_ordem', publicando: true }),
  falha_publicacao: [
    'entrada', 'configuracao', 'build', 'check', 'validacao', 'backup', 'apply', 'check_pos_apply', 'marca',
    'integracao', 'registro', 'push', 'merge_dev', 'inesperada', 'desconhecida', undefined,
  ].flatMap((etapa) => [{ etapa, publicado: false }, { etapa, publicado: true }]),
  conversa_falhou: ['limite_plano', 'sem_acesso', 'instavel', 'configuracao', 'tempo', 'orcamento', 'json_invalido', 'falha', 'retrato', 'ocupado', undefined]
    .map((motivo) => ({ motivo })),
  ajuste_falhou: ['limite_plano', 'sem_acesso', 'instavel', 'configuracao', 'tempo', 'orcamento', 'json_invalido', 'falha', 'branch_divergente', 'ocupado', 'teto', undefined]
    .map((motivo) => ({ motivo })),
  ajuste_sem_mudanca: [{}, { explicacao: 'Já estava certo.' }, { descartado: true, explicacao: 'Ela ainda repetiu.' }],
  comando_falhou: [{ incerto: false }, { incerto: true }],
  conversa_interrompida: [{ quantas: 1 }, { quantas: 3 }],
  limite_plano: [{}, { volta: null }],
};

test('todo aviso, em toda variação, sai em linguagem de gente', () => {
  for (const tipo of TIPOS_AVISO) {
    for (const variacao of VARIACOES[tipo] || [{}]) {
      const texto = formatarAviso(tipo, { ...DADOS, ...variacao });
      const rotulo = `${tipo} ${JSON.stringify(variacao)}: ${texto}`;
      // O nome da versão guardada é a única referência que a equipe precisa para juntar o código à mão.
      const conferido = tipo === 'conflito_dev' ? texto.replace(DADOS.branch, '') : texto;
      assert.ok(texto.length > 20, rotulo);
      assert.doesNotMatch(conferido, REGEX_TECNICO, rotulo);
      assert.doesNotMatch(conferido, REGEX_SNAKE, rotulo);
      assert.doesNotMatch(texto, /5521994037748/, rotulo);
    }
  }
});

test('aviso sem nenhum dado também sai inteiro', () => {
  for (const tipo of TIPOS_AVISO) {
    const texto = formatarAviso(tipo);
    assert.doesNotMatch(texto, /undefined|null|NaN|\(\)|  /, `${tipo}: ${texto}`);
  }
});

test('o aviso de limite diz quando ela volta, no horário de Brasília', () => {
  const texto = formatarAviso('limite_plano', { volta: '2026-12-16T22:00:00.000Z', agora: AGORA });
  assert.match(texto, /hoje às 19h/);
  assert.match(formatarAviso('limite_plano', { agora: AGORA }), /assim que liberar/);
});

test('descreverMomento usa hoje, amanhã ou o dia', () => {
  assert.equal(descreverMomento('2026-12-16T22:00:00.000Z', AGORA), 'hoje às 19h');
  assert.equal(descreverMomento('2026-12-17T05:30:00.000Z', AGORA), 'amanhã às 2h30');
  assert.equal(descreverMomento('2026-12-18T22:00:00.000Z', AGORA), 'dia 18/12 às 19h');
  assert.equal(descreverMomento('isso não é data', AGORA), '');
});

test('o cliente aparece pelo nome, nunca pelo slug', () => {
  assert.equal(nomeDoCliente('clinica_nubia_oficial', { clinica_nubia_oficial: 'NB Bronze' }), 'NB Bronze');
  assert.equal(nomeDoCliente('arte_bronze'), 'Arte Bronze');
  assert.equal(nomeDoCliente(null), '');
  assert.equal(nomeDoCliente('infraestrutura'), '');
});

test('o relatório do caso sai sem arquivo, teste cru nem nome de código, e diz como pedir a parte técnica', () => {
  const texto = formatarMensagem({
    grupo: { tenant: 'arte_bronze', ocorrencias: 3, ultimo: new Date('2026-12-16T17:05:00.000Z') },
    relatorio: {
      tenant: 'arte_bronze',
      sintoma: 'A IA perguntou o horário duas vezes.',
      causa: 'Ela não lembrava que o cliente já tinha respondido.',
      detalhe_tecnico: 'n8n/sources/salon/salon_engine.js: compor_resposta ignora missing',
      contexto: 'Aconteceu 3 vezes desde ontem, só nesse cliente.',
      tipo: 'correcao',
      pergunta: null,
      correcao_resumo: 'Agora ela guarda o horário que o cliente já disse.',
      arquivos: ['n8n/sources/salon/salon_engine.js'],
      testes: 'Todos os testes passaram.',
      gemini_real: 'aprovado',
      workflows: ['wf_salon'],
      branch: 'vigia/20261216-1936-1',
      precisa_humano: false,
    },
    correcao: { codigo: 'F7K2' },
    custoUsd: 1.25,
    agora: AGORA,
  });
  assert.match(texto, /^🟡 \*Arte Bronze\* · urgência média/);
  assert.match(texto, /3 vezes, a última hoje às 14h05/);
  assert.match(texto, /A IA perguntou o horário duas vezes\./);
  assert.match(texto, /Agora ela guarda o horário/);
  assert.match(texto, /publicar F7K2/);
  assert.match(texto, /recusar F7K2/);
  assert.match(texto, /parte técnica/);
  assert.doesNotMatch(texto, /salon_engine|\.js|wf_salon|vigia\/|arte_bronze|compor_resposta/);
});
