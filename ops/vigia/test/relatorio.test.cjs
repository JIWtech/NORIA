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
  assert.match(texto, /3 vezes/);
  assert.match(texto, /O cliente pode remarcar com menos de 2h de antecedência\?/);
  assert.equal(/\bpublicar\b/i.test(texto), false);
});

test('formatarMensagem de correcao traz o caso, como aprovar e o convite para conversar', () => {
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

  assert.match(texto, /^🟡 \*NB Bronze\* · urgência média · 2 vezes/);
  assert.match(texto, /\*\*\*\*7748/);
  assert.match(texto, /j\*\*\*@cliente\.com/);
  assert.equal(texto.includes('5521994037748'), false);
  assert.equal(texto.includes('joao@cliente.com'), false);
  assert.match(texto, /\nPra colocar no ar, mande: publicar F7K2\nPra descartar, mande: recusar F7K2\n/);
  assert.ok(texto.endsWith('\nQuer saber mais, inclusive a parte técnica? É só responder esta mensagem.'));
});

test('relatório sem detalhe_tecnico é inválido', () => {
  const { detalhe_tecnico: _d, ...sem } = criarRelatorioValido();
  const r = validarRelatorio(sem);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('detalhe_tecnico')));
  const { contexto: _c, ...semContexto } = criarRelatorioValido();
  assert.ok(validarRelatorio(semContexto).erros.some((e) => e.includes('contexto')));
});

test('mensagem traz o contexto mascarado e deixa o detalhe técnico para quem perguntar', () => {
  const texto = formatarMensagem({
    relatorio: criarRelatorioValido({
      detalhe_tecnico: 'noria_core.js, função compor()',
      contexto: 'cliente 5521994037748 pediu horário; 2 vezes desde ontem',
    }),
    correcao: { codigo: 'F7K2' },
  });
  assert.ok(texto.split('\n').includes('*Mais contexto:* cliente ****7748 pediu horário; 2 vezes desde ontem'));
  assert.equal(texto.includes('noria_core.js'), false);
});

test('mensagem sem correção também termina com o convite para conversar', () => {
  const texto = formatarMensagem({ relatorio: criarRelatorioValido({ tipo: 'sem_acao', correcao_resumo: null }) });
  assert.match(texto, /Não precisa mudar nada/);
  assert.ok(texto.endsWith('É só responder esta mensagem.'));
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
    agora: new Date('2026-12-11T18:00:00Z'),
  });

  assert.equal(texto.split('\n')[0], '🟡 *NB Bronze* · urgência média · 2 vezes, a última hoje às 14h05');
});

test('formatarMensagem de correcao conta o que mudou sem citar arquivos', () => {
  const comResumo = formatarMensagem({
    grupo: { tenant: 'NB Bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      correcao_resumo: 'instrução do compositor + regra do auditor',
      arquivos: ['n8n/sources/noria_core.js'],
    }),
    correcao: { codigo: 'F7K2' },
  });
  assert.ok(comResumo.split('\n').includes('*O que eu mudei:* instrução do compositor + regra do auditor'));
  assert.equal(comResumo.includes('noria_core.js'), false);
});

test('formatarMensagem mascara campos livres mas preserva o código', () => {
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
  assert.equal(comBranch.includes('mande: publicar 20261211\n'), true);
  assert.equal(comBranch.includes('mande: recusar 20261211\n'), true);

  const decisao = formatarMensagem({
    grupo: { tenant: 'nb-bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      tipo: 'decisao_negocio',
      pergunta: 'Confirmar política para 5521994037748?',
      correcao_resumo: null,
      branch: null,
    }),
  });
  assert.match(decisao, /Preciso que vocês decidam:\* Confirmar política para \*\*\*\*7748\?/);

  const comResumoMascarado = formatarMensagem({
    grupo: { tenant: 'nb-bronze', ocorrencias: 1, ultimo: new Date('2026-12-11T17:05:00Z') },
    relatorio: criarRelatorioValido({
      correcao_resumo: 'ajusta caso de joao@cliente.com e +55 21 99403-7748',
    }),
    correcao: { codigo: 'F7K2' },
  });
  assert.match(comResumoMascarado, /j\*\*\*@cliente\.com/);
  assert.match(comResumoMascarado, /\*\*\*\*7748/);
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

test('formatarAviso rejeita tipo desconhecido', () => {
  assert.throws(() => formatarAviso('desconhecido', {}), /Tipo de aviso desconhecido/);
});

test('publicado diz quem aprovou pelo nome e, sem nome, nunca pelo número inteiro', () => {
  const dados = { codigo: 'F7K2', tenant: 'nb_bronze', autor: '5521994037748', desatualizadas: ['Q9ZT'] };
  const comNome = formatarAviso('publicado', { ...dados, autorNome: 'João', nomesClientes: { nb_bronze: 'NB Bronze' } });
  assert.match(comNome, /A correção F7K2 \(NB Bronze\) já está no ar, aprovada por João\./);
  assert.match(comNome, /Q9ZT/);
  const semNome = formatarAviso('publicado', dados);
  assert.match(semNome, /\*\*\*\*7748/);
  assert.equal(semNome.includes('5521994037748'), false);
});

test('conflito_dev informa o nome da versão que alguém precisa juntar à mão', () => {
  const conflito = formatarAviso('conflito_dev', { codigo: 'F7K2', branch: 'vigia/20261211-1405-1' });
  assert.match(conflito, /já está no ar[\s\S]*GitHub[\s\S]*vigia\/20261211-1405-1/);
});

test('falha_publicacao traduz a etapa e não leva o detalhe técnico nem segredo', () => {
  const aviso = formatarAviso('falha_publicacao', {
    codigo: 'F7K2',
    tenant: 'nb-bronze',
    etapa: 'check',
    detalhe: 'diff fora do escopo para 5521994037748 com token=segredo-pub-99',
    N8N_API_KEY: 'segredo-pub-99',
  });
  assert.match(aviso, /Não publiquei a correção F7K2 \(Nb Bronze\): a conferência de segurança não bateu/);
  assert.match(aviso, /Nada mudou pros clientes/);
  assert.equal(/diff|5521994037748|segredo-pub-99/.test(aviso), false);
});

test('teto_diario mostra gasto, limite e quando volta, e sai inteiro sem os valores', () => {
  const agora = new Date('2026-12-16T18:00:00.000Z');
  const completo = formatarAviso('teto_diario', { gastoUsd: 20.5, tetoUsd: 20, cotacao: 5, volta: '2026-12-17T00:00:00.000Z', agora });
  assert.match(completo, /R\$ 102,50 de R\$ 100,00/);
  assert.match(completo, /hoje às 21h/);
  assert.match(formatarAviso('teto_diario'), /quando o dia virar/);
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
  assert.match(formatarAviso('teto_conversa'), /gastei o que podia por hoje[\s\S]*Publicar e recusar continuam funcionando/);
  assert.match(formatarAviso('ajuste_sem_mudanca', { codigo: 'AB2C' }), /AB2C continua valendo/);
  assert.match(formatarAviso('ajuste_sem_mudanca', {}), /não precisei mudar nada/);
  const falhou = formatarAviso('ajuste_falhou', { codigo: 'AB2C', motivo: 'tempo', detalhe: 'ligue 5521994037741' });
  assert.match(falhou, /demorou demais[\s\S]*AB2C continua valendo/);
  assert.equal(/5521994037741/.test(falhou), false);
  assert.match(formatarAviso('conversa_falhou', { motivo: 'limite_plano' }), /limite de uso do Claude/);
  assert.match(formatarAviso('conversa_falhou', { motivo: 'tempo' }), /Demorei demais/);
});
