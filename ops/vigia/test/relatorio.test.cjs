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
    detalhe_tecnico: 'noria_core.js, compositor: ignora missing do check_availability',
    contexto: 'cliente pediu horário sem dizer o serviço; 3 vezes desde ontem',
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

test('validarRelatorio exige correcao_resumo como string ou null e exige não nulo em correcao', () => {
  const semCampo = criarRelatorioValido();
  delete semCampo.correcao_resumo;
  const resSemCampo = validarRelatorio(semCampo);
  assert.equal(resSemCampo.ok, false);
  assert.ok(resSemCampo.erros.some((e) => e.includes('correcao_resumo')));

  const tipoInvalido = validarRelatorio(criarRelatorioValido({ correcao_resumo: 123 }));
  assert.equal(tipoInvalido.ok, false);
  assert.ok(tipoInvalido.erros.some((e) => e.includes('correcao_resumo')));

  assert.deepEqual(
    validarRelatorio(criarRelatorioValido({ tipo: 'sem_acao', correcao_resumo: null, branch: null })),
    { ok: true, erros: [] },
  );
  assert.deepEqual(
    validarRelatorio(criarRelatorioValido({ correcao_resumo: 'ajusta regra do auditor' })),
    { ok: true, erros: [] },
  );
});

test('validarRelatorio em tipo correcao exige branch e correcao_resumo não nulos nem vazios', () => {
  const semBranch = validarRelatorio(criarRelatorioValido({ branch: null }));
  assert.equal(semBranch.ok, false);
  assert.ok(semBranch.erros.some((e) => e.includes('branch')));

  const branchVazio = validarRelatorio(criarRelatorioValido({ branch: '   ' }));
  assert.equal(branchVazio.ok, false);
  assert.ok(branchVazio.erros.some((e) => e.includes('branch')));

  const semResumo = validarRelatorio(criarRelatorioValido({ correcao_resumo: null }));
  assert.equal(semResumo.ok, false);
  assert.ok(semResumo.erros.some((e) => e.includes('correcao_resumo')));

  const resumoVazio = validarRelatorio(criarRelatorioValido({ correcao_resumo: '   ' }));
  assert.equal(resumoVazio.ok, false);
  assert.ok(resumoVazio.erros.some((e) => e.includes('correcao_resumo')));

  const decisaoSemBranch = validarRelatorio(criarRelatorioValido({
    tipo: 'decisao_negocio',
    pergunta: 'Podemos cobrar taxa de no-show?',
    correcao_resumo: null,
    branch: null,
  }));
  assert.deepEqual(decisaoSemBranch, { ok: true, erros: [] });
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
  assert.ok(texto.endsWith('Responda: publicar F7K2  ·  recusar F7K2\nResponda esta mensagem para conversar sobre o caso.'));
});

test('relatório sem detalhe_tecnico é inválido', () => {
  const { detalhe_tecnico: _d, ...sem } = criarRelatorioValido();
  const r = validarRelatorio(sem);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('detalhe_tecnico')));
  const { contexto: _c, ...semContexto } = criarRelatorioValido();
  assert.ok(validarRelatorio(semContexto).erros.some((e) => e.includes('contexto')));
});

test('mensagem traz detalhe técnico e contexto mascarados', () => {
  const texto = formatarMensagem({
    relatorio: criarRelatorioValido({
      detalhe_tecnico: 'noria_core.js, função compor()',
      contexto: 'cliente 5521994037748 pediu horário; 2 vezes desde ontem',
    }),
    correcao: { codigo: 'F7K2' },
  });
  const linhas = texto.split('\n');
  const iCausa = linhas.findIndex((l) => l.startsWith('Causa:'));
  assert.equal(linhas[iCausa + 1], 'Detalhe técnico: noria_core.js, função compor()');
  assert.equal(linhas[iCausa + 2], 'Contexto: cliente ****7748 pediu horário; 2 vezes desde ontem');
});

test('mensagem termina com o convite para conversar', () => {
  const texto = formatarMensagem({ relatorio: criarRelatorioValido({ tipo: 'sem_acao', correcao_resumo: null }) });
  assert.ok(texto.endsWith('\nResponda esta mensagem para conversar sobre o caso.'));
});

test('pedidoPor aparece na mensagem', () => {
  const texto = formatarMensagem({ relatorio: criarRelatorioValido(), correcao: { codigo: 'XY3Z' }, pedidoPor: 'Wesley' });
  const linhas = texto.split('\n');
  assert.equal(linhas[linhas.length - 2], 'Ajuste pedido por Wesley.');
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

test('formatarMensagem mascara campos livres mas preserva branch vigia/20261211-1405-1 e código', () => {
  const comBranch = formatarMensagem({
    grupo: { tenant: 'nb-bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      sintoma: 'cliente 5521994037748 recebeu erro',
      causa: 'e-mail maria@cliente.com falhou na validação',
      correcao_resumo: null,
      arquivos: [],
      branch: 'vigia/20261211-1405-1',
    }),
    correcao: { codigo: '20261211' },
  });

  assert.match(comBranch, /\*\*\*\*7748/);
  assert.match(comBranch, /m\*\*\*@cliente\.com/);
  assert.equal(comBranch.includes('Correção: branch vigia/20261211-1405-1'), true);
  assert.equal(comBranch.includes('\nResponda: publicar 20261211  ·  recusar 20261211\n'), true);

  const decisao = formatarMensagem({
    grupo: { tenant: 'nb-bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      tipo: 'decisao_negocio',
      pergunta: 'Confirmar política para 5521994037748?',
      correcao_resumo: null,
      branch: null,
    }),
  });
  assert.match(decisao, /Pergunta: Confirmar política para \*\*\*\*7748\?/);

  const comResumoMascarado = formatarMensagem({
    grupo: { tenant: 'nb-bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      correcao_resumo: 'ajusta caso de joao@cliente.com e +55 21 99403-7748',
      arquivos: ['docs/20261211-1405-nota.md'],
    }),
    correcao: { codigo: 'F7K2' },
  });
  assert.match(comResumoMascarado, /j\*\*\*@cliente\.com/);
  assert.match(comResumoMascarado, /\*\*\*\*7748/);
  assert.equal(comResumoMascarado.includes('docs/20261211-1405-nota.md'), true);
});

test('formatarMensagem oculta segredo numérico antes de mascarar campos livres', () => {
  const segredoNumerico = 'sk-123456789012';
  const texto = formatarMensagem({
    grupo: {
      tenant: 'nb-bronze',
      ocorrencias: 1,
      ultimo: new Date('2026-12-11T17:05:00Z'),
      API_KEY: segredoNumerico,
    },
    relatorio: criarRelatorioValido({
      sintoma: `falha com ${segredoNumerico} para 5521994037748`,
    }),
  });

  assert.equal(texto.includes(segredoNumerico), false);
  assert.equal(texto.includes('sk-'), false);
  assert.match(texto, /\[OCULTO\]/);
  assert.match(texto, /\*\*\*\*7748/);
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

test('formatarAviso preserva branch vigia/20261211-1405-1, código e versão enquanto mascara detalhe', () => {
  const conflito = formatarAviso('conflito_dev', {
    codigo: 'F7K2',
    tenant: 'nb-bronze',
    branch: 'vigia/20261211-1405-1',
    detalhe: 'conflito com caso 5521994037748',
  });
  assert.equal(conflito.includes('vigia/20261211-1405-1'), true);
  assert.match(conflito, /\*\*\*\*7748/);
  assert.equal(conflito.includes('5521994037748'), false);

  const publicado = formatarAviso('publicado', {
    codigo: '20261211',
    tenant: 'nb-bronze',
    autor: '5521994037748',
    antes: '20261211-1405',
    depois: '20261211-1500',
    desatualizadas: ['20261210'],
  });
  assert.equal(publicado.includes('20261211-1405 → 20261211-1500'), true);
  assert.equal(publicado.includes('Correção 20261211'), true);
  assert.equal(publicado.includes('20261210'), true);
  assert.match(publicado, /\*\*\*\*7748/);
});

test('formatarAviso formata falha_publicacao com etapa, preserva branch e mascara detalhe', () => {
  const aviso = formatarAviso('falha_publicacao', {
    codigo: 'F7K2',
    tenant: 'nb-bronze',
    etapa: 'check',
    branch: 'vigia/20261211-1405-1',
    detalhe: 'diff fora do escopo para 5521994037748 com token=segredo-pub-99',
    N8N_API_KEY: 'segredo-pub-99',
  });

  assert.match(aviso, /F7K2/);
  assert.match(aviso, /nb-bronze/);
  assert.match(aviso, /check/);
  assert.equal(aviso.includes('vigia/20261211-1405-1'), true);
  assert.match(aviso, /\*\*\*\*7748/);
  assert.equal(aviso.includes('5521994037748'), false);
  assert.equal(aviso.includes('segredo-pub-99'), false);
});

test('formatarAviso formata teto_diario com gasto e teto em USD e sem valores opcionais', () => {
  const completo = formatarAviso('teto_diario', { gastoUsd: 20.5, tetoUsd: 20 });
  assert.match(completo, /teto diário/i);
  assert.match(completo, /US\$ 20\.50/);
  assert.match(completo, /US\$ 20\.00/);

  const minimo = formatarAviso('teto_diario');
  assert.match(minimo, /teto diário/i);
});

test('relatorio.schema.json é compatível com draft 2020-12, bloqueia additionalProperties e não usa if/then', () => {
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
  assert.equal(schema.if, undefined);
  assert.equal(schema.then, undefined);
  assert.equal(schema.else, undefined);
});

test('avisos da conversa: teto, ajuste sem mudança, ajuste falhou e conversa falhou', () => {
  assert.equal(
    formatarAviso('teto_conversa'),
    'Teto de custo do dia atingido; volto amanhã. publicar/recusar seguem funcionando.',
  );
  assert.match(formatarAviso('ajuste_sem_mudanca', { codigo: 'AB2C' }), /AB2C continua valendo/);
  assert.match(formatarAviso('ajuste_sem_mudanca', {}), /sem mudança/);
  const falhou = formatarAviso('ajuste_falhou', { codigo: 'AB2C', motivo: 'tempo', detalhe: 'ligue 5521994037741' });
  assert.match(falhou, /AB2C/);
  assert.match(falhou, /tempo/);
  assert.equal(/5521994037741/.test(falhou), false);
  assert.match(formatarAviso('conversa_falhou', { motivo: 'limite_plano' }), /Limite do plano/);
  assert.match(formatarAviso('conversa_falhou', { motivo: 'tempo' }), /Não consegui responder/);
});
