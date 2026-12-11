'use strict';
// Testes do relatório, esquema JSON e mascaramento (Tarefa 4).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  validarRelatorio,
  mascarar,
  formatarMensagem,
  formatarAviso,
} = require('../lib/relatorio.cjs');

const SCHEMA_PATH = path.join(__dirname, '..', 'investigador', 'relatorio.schema.json');

function criarRelatorioValido(sobrepor = {}) {
  return {
    tenant: 'NB Bronze',
    sintoma: 'contingência no pedido de agenda sem serviço',
    causa: 'o compositor não pedia os dados de check_availability.missing',
    tipo: 'correcao',
    correcao_resumo: 'instrução do compositor + regra do auditor',
    pergunta: null,
    arquivos: ['n8n/sources/noria_core.js'],
    testes: 'serviços 74/74, release 1128/0',
    gemini_real: 'aprovado',
    workflows: ['CORE compartilhado'],
    branch: 'vigia/F7K2',
    precisa_humano: false,
    ...sobrepor,
  };
}

test('mascarar substitui telefone corrido de 13 dígitos por ****7748', () => {
  assert.equal(mascarar('Cliente 5521994037748 pediu agenda'), 'Cliente ****7748 pediu agenda');
});

test('mascarar substitui telefone formatado +55 21 99403-7748 por ****7748', () => {
  assert.equal(mascarar('Contato +55 21 99403-7748 retornou erro'), 'Contato ****7748 retornou erro');
});

test('mascarar mascara e-mail mantendo inicial e domínio e preserva datas ISO e contagens', () => {
  const entrada = 'Em 2026-12-11, maria.silva@exemplo.com.br rodou 74/74 testes com (21) 3344-5566.';
  const esperado = 'Em 2026-12-11, m***@exemplo.com.br rodou 74/74 testes com ****5566.';
  assert.equal(mascarar(entrada), esperado);
});

test('validarRelatorio rejeita relatório sem causa', () => {
  const relatorio = criarRelatorioValido();
  delete relatorio.causa;
  const resultado = validarRelatorio(relatorio);
  assert.equal(resultado.ok, false);
  assert.ok(resultado.erros.some((e) => e.includes('causa')));
});

test('validarRelatorio aceita relatório completo de correcao', () => {
  const resultado = validarRelatorio(criarRelatorioValido());
  assert.deepEqual(resultado, { ok: true, erros: [] });
});

test('validarRelatorio exige pergunta quando tipo é decisao_negocio', () => {
  const semPergunta = validarRelatorio(criarRelatorioValido({
    tipo: 'decisao_negocio',
    pergunta: '',
    branch: null,
  }));
  assert.equal(semPergunta.ok, false);
  assert.ok(semPergunta.erros.some((e) => e.includes('pergunta')));

  const comPergunta = validarRelatorio(criarRelatorioValido({
    tipo: 'decisao_negocio',
    pergunta: 'Devemos aceitar agendamento sem escolher profissional?',
    branch: null,
  }));
  assert.deepEqual(comPergunta, { ok: true, erros: [] });
});

test('validarRelatorio rejeita campo adicional desconhecido e enum inválido', () => {
  const resultado = validarRelatorio(criarRelatorioValido({
    tipo: 'invalido',
    gemini_real: 'talvez',
    campo_extra: 'nao permitido',
  }));
  assert.equal(resultado.ok, false);
  assert.ok(resultado.erros.some((e) => e.includes('tipo')));
  assert.ok(resultado.erros.some((e) => e.includes('gemini_real')));
  assert.ok(resultado.erros.some((e) => e.includes('campo_extra')));
});

test('validarRelatorio exige correcao_resumo como string ou null', () => {
  const semCampo = criarRelatorioValido();
  delete semCampo.correcao_resumo;
  const resSemCampo = validarRelatorio(semCampo);
  assert.equal(resSemCampo.ok, false);
  assert.ok(resSemCampo.erros.some((e) => e.includes('correcao_resumo')));

  const tipoInvalido = validarRelatorio(criarRelatorioValido({ correcao_resumo: 123 }));
  assert.equal(tipoInvalido.ok, false);
  assert.ok(tipoInvalido.erros.some((e) => e.includes('correcao_resumo')));

  assert.deepEqual(validarRelatorio(criarRelatorioValido({ correcao_resumo: null })), { ok: true, erros: [] });
  assert.deepEqual(
    validarRelatorio(criarRelatorioValido({ correcao_resumo: 'ajusta regra do auditor' })),
    { ok: true, erros: [] },
  );
});

test('formatarMensagem de decisao_negocio traz a pergunta e não traz publicar', () => {
  const texto = formatarMensagem({
    grupo: {
      tenant: 'NB Bronze',
      assinatura: 'nb-bronze:politica',
      ocorrencias: 3,
      ultimo: new Date('2026-12-11T17:05:00.000Z'),
    },
    relatorio: criarRelatorioValido({
      tipo: 'decisao_negocio',
      pergunta: 'O cliente pode remarcar com menos de 2h de antecedência?',
      arquivos: [],
      branch: null,
      gemini_real: 'nao_rodado',
      testes: '',
    }),
    custoUsd: 0.42,
  });

  assert.match(texto, /NB Bronze/);
  assert.match(texto, /3 ocorrências/);
  assert.match(texto, /O cliente pode remarcar com menos de 2h de antecedência\?/);
  assert.equal(/\bpublicar\b/i.test(texto), false);
});

test('formatarMensagem de correcao segue o formato do desenho e termina com comando de aprovação', () => {
  const texto = formatarMensagem({
    grupo: {
      tenant: 'NB Bronze',
      assinatura: 'nb-bronze:services_contingency',
      ocorrencias: 2,
      ultimo: new Date('2026-12-11T17:05:00.000Z'),
    },
    relatorio: criarRelatorioValido({
      sintoma: 'contingência para 5521994037748 e joao@cliente.com',
    }),
    correcao: { codigo: 'F7K2' },
    custoUsd: 1.25,
  });

  assert.match(texto, /^🔎 NB Bronze · 2 ocorrências/);
  assert.match(texto, /\*\*\*\*7748/);
  assert.match(texto, /j\*\*\*@cliente\.com/);
  assert.equal(texto.includes('5521994037748'), false);
  assert.equal(texto.includes('joao@cliente.com'), false);
  assert.ok(texto.endsWith('Responda: publicar F7K2  ·  recusar F7K2'));
});

test('formatarMensagem converte horário para America/Sao_Paulo (2026-12-11T17:05:00Z -> 14:05)', () => {
  const texto = formatarMensagem({
    grupo: {
      tenant: 'NB Bronze',
      assinatura: 'nb-bronze:services_contingency',
      ocorrencias: 2,
      ultimo: new Date('2026-12-11T17:05:00Z'),
    },
    relatorio: criarRelatorioValido(),
    correcao: { codigo: 'F7K2' },
  });

  assert.equal(texto.split('\n')[0], '🔎 NB Bronze · 2 ocorrências · 14:05');
});

test('formatarMensagem de correcao exibe correcao_resumo com arquivos e mantém comportamento atual sem resumo', () => {
  const comResumo = formatarMensagem({
    grupo: { tenant: 'NB Bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      correcao_resumo: 'instrução do compositor + regra do auditor',
      arquivos: ['n8n/sources/noria_core.js'],
    }),
    correcao: { codigo: 'F7K2' },
  });
  assert.ok(
    comResumo.split('\n').includes('Correção: instrução do compositor + regra do auditor (n8n/sources/noria_core.js)'),
  );

  const semResumo = formatarMensagem({
    grupo: { tenant: 'NB Bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      correcao_resumo: null,
      arquivos: ['n8n/sources/noria_core.js'],
    }),
    correcao: { codigo: 'F7K2' },
  });
  assert.ok(semResumo.split('\n').includes('Correção: n8n/sources/noria_core.js'));
});

test('formatarAviso nunca expõe valores de variáveis com KEY ou TOKEN passados em dados', () => {
  const segredoKey = 'sk-chave-super-secreta-999';
  const segredoToken = 'oauth-token-secreto-888';

  const aviso = formatarAviso('falha_investigador', {
    tenant: 'NB Bronze',
    detalhe: `Falha de rede com ${segredoKey} e Bearer ${segredoToken} (GEMINI_API_KEY=${segredoKey})`,
    GEMINI_API_KEY: segredoKey,
    CLAUDE_CODE_OAUTH_TOKEN: segredoToken,
  });

  assert.equal(aviso.includes(segredoKey), false);
  assert.equal(aviso.includes(segredoToken), false);
  assert.match(aviso, /NB Bronze/);
});

test('formatarAviso formata todos os tipos suportados e rejeita tipo desconhecido', () => {
  assert.match(formatarAviso('limite_plano', { tenant: 'NB Bronze' }), /limite/i);
  assert.match(
    formatarAviso('publicado', {
      codigo: 'F7K2',
      tenant: 'NB Bronze',
      autor: '5521994037748',
      antes: 'v1',
      depois: 'v2',
      rollback: 'reativar v1 no n8n',
    }),
    /F7K2[\s\S]*\*\*\*\*7748[\s\S]*v1[\s\S]*v2/,
  );
  assert.match(formatarAviso('recusado', { codigo: 'F7K2', motivo: 'vencido' }), /F7K2[\s\S]*vencido/);
  assert.match(formatarAviso('conflito_dev', { codigo: 'F7K2', branch: 'vigia/F7K2' }), /dev[\s\S]*vigia\/F7K2/);

  assert.throws(() => formatarAviso('desconhecido', {}), /Tipo de aviso desconhecido/);
});

test('relatorio.schema.json é compatível com draft 2020-12 e bloqueia additionalProperties', () => {
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));

  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);

  const obrigatorios = [
    'tenant',
    'sintoma',
    'causa',
    'tipo',
    'correcao_resumo',
    'arquivos',
    'testes',
    'gemini_real',
    'workflows',
    'branch',
    'precisa_humano',
  ];
  for (const campo of obrigatorios) {
    assert.ok(schema.required.includes(campo), `campo obrigatório ausente no schema: ${campo}`);
  }
  assert.deepEqual(schema.properties.correcao_resumo.type, ['string', 'null']);
  assert.deepEqual(schema.properties.tipo.enum, ['correcao', 'decisao_negocio', 'sem_acao']);
  assert.deepEqual(schema.properties.gemini_real.enum, ['aprovado', 'reprovado', 'nao_rodado']);
  assert.ok(schema.if && schema.then && schema.then.required.includes('pergunta'));
});
