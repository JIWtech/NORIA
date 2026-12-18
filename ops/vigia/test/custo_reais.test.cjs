'use strict';
// Custo em reais (cotação PTAX do dia), parte do teto diário e uso do plano do Claude nas mensagens do grupo.

const test = require('node:test');
const assert = require('node:assert/strict');

const { formatarReal, descreverCusto } = require('../lib/linguagem.cjs');
const { formatarMensagem, formatarAviso } = require('../lib/relatorio.cjs');
const { criarCotacaoDolar, montarUrlPtax } = require('../lib/cotacao.cjs');
const { criarFiltroStream, lerUsoDoPlano } = require('../lib/saida_claude.cjs');

function relatorioValido(sobrepor = {}) {
  return {
    tenant: 'nb_bronze',
    sintoma: 'A IA respondeu o preço errado.',
    causa: 'Promoção vencida ainda valendo.',
    detalhe_tecnico: 'x',
    contexto: 'Três clientes.',
    tipo: 'correcao',
    pergunta: null,
    correcao_resumo: 'Tirei a promoção vencida.',
    arquivos: [],
    testes: 'Passaram',
    gemini_real: 'aprovado',
    workflows: [],
    branch: 'vigia/x',
    precisa_humano: false,
    ...sobrepor,
  };
}

test('formatarReal converte com a cotação e usa vírgula e ponto de milhar', () => {
  assert.equal(formatarReal(0.42, 5), 'R$ 2,10');
  assert.equal(formatarReal(1000, 5), 'R$ 5.000,00');
});

test('descreverCusto mostra reais, parte do teto do dia, uso de hoje e o plano do Claude', () => {
  const texto = descreverCusto({
    custoUsd: 1, cotacao: 5, tetoDiaUsd: 20, gastoHojeUsd: 5, plano: { cincoHoras: 0.77, semana: 0.57 },
  });
  assert.equal(
    texto,
    'Gastei R$ 5,00 nessa análise · 5% do teto do dia (usado hoje: 25%) · plano do Claude: 77% da janela de 5h e 57% da semana.',
  );
});

test('descreverCusto sem teto nem plano fica só com os reais; sem cotação usa 5,50', () => {
  assert.equal(descreverCusto({ custoUsd: 1 }), 'Gastei R$ 5,50 nessa análise.');
  assert.equal(descreverCusto({ custoUsd: null }), '');
});

test('descreverCusto diz "menos de 1%" para fatia pequena e mostra só a janela que veio', () => {
  const texto = descreverCusto({ custoUsd: 0.05, cotacao: 5, tetoDiaUsd: 20, gastoHojeUsd: 0.05, plano: { cincoHoras: 0.3, semana: null } });
  assert.equal(texto, 'Gastei R$ 0,25 nessa análise · menos de 1% do teto do dia (usado hoje: menos de 1%) · plano do Claude: 30% da janela de 5h.');
});

test('formatarMensagem do caso traz o custo em reais e não fala mais em dólar', () => {
  const texto = formatarMensagem({
    grupo: { tenant: 'nb_bronze', ocorrencias: 1 },
    relatorio: relatorioValido(),
    correcao: { codigo: 'F7K2' },
    custoUsd: 1,
    custo: { cotacao: 5, tetoDiaUsd: 20, gastoHojeUsd: 5, plano: { cincoHoras: 0.77, semana: 0.57 } },
  });
  assert.match(texto, /Gastei R\$ 5,00 nessa análise · 5% do teto do dia \(usado hoje: 25%\) · plano do Claude: 77%/);
  assert.equal(texto.includes('US$'), false);
});

test('aviso de teto diário fala em reais com a cotação recebida', () => {
  const texto = formatarAviso('teto_diario', { gastoUsd: 20.5, tetoUsd: 20, cotacao: 5 });
  assert.match(texto, /R\$ 102,50 de R\$ 100,00/);
  assert.equal(texto.includes('US$'), false);
});

function respostaPtax(valores) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ value: valores.map((v, i) => ({ cotacaoVenda: v, dataHoraCotacao: `2026-12-1${i} 13:00:00.000` })) }),
  };
}

test('montarUrlPtax pede a última semana em datas de Brasília no formato do Banco Central', () => {
  // 18/12 01:00 UTC ainda é 17/12 em Brasília.
  const url = montarUrlPtax(new Date('2026-12-18T01:00:00.000Z'));
  assert.match(url, /^https:\/\/olinda\.bcb\.gov\.br\/olinda\/servico\/PTAX\//);
  assert.match(url, /@dataInicial='12-10-2026'/);
  assert.match(url, /@dataFinalCotacao='12-17-2026'/);
});

test('cotação usa a PTAX de venda mais recente e busca uma vez por dia', async () => {
  const chamadas = [];
  const obter = criarCotacaoDolar({
    fetchImpl: async (url) => { chamadas.push(url); return respostaPtax([5.31, 5.42]); },
    env: {},
    agora: () => new Date('2026-12-18T15:00:00.000Z'),
    cache: {},
  });
  assert.equal(await obter(), 5.42);
  assert.equal(await obter(), 5.42);
  assert.equal(chamadas.length, 1);
});

test('cotação sem Banco Central usa NORIA_VIGIA_COTACAO_DOLAR e só tenta de novo depois de 1 hora', async () => {
  let agora = new Date('2026-12-18T15:00:00.000Z');
  let chamadas = 0;
  const logs = [];
  const obter = criarCotacaoDolar({
    fetchImpl: async () => { chamadas += 1; throw new Error('getaddrinfo EAI_AGAIN'); },
    env: { NORIA_VIGIA_COTACAO_DOLAR: '5,10' },
    agora: () => agora,
    cache: {},
    aoLog: (m) => logs.push(m),
  });
  assert.equal(await obter(), 5.1);
  assert.equal(await obter(), 5.1);
  assert.equal(chamadas, 1);
  assert.equal(logs.length, 1);
  agora = new Date(agora.getTime() + 61 * 60 * 1000);
  await obter();
  assert.equal(chamadas, 2);
});

test('cotação absurda do Banco Central ou do ambiente cai no padrão 5,50', async () => {
  const obter = criarCotacaoDolar({
    fetchImpl: async () => respostaPtax([0]),
    env: { NORIA_VIGIA_COTACAO_DOLAR: '99' },
    agora: () => new Date('2026-12-18T15:00:00.000Z'),
    cache: {},
  });
  assert.equal(await obter(), 5.5);
});

const EVENTO_LIMITE = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    rateLimitType: 'five_hour',
    unifiedWindows: { five_hour: { utilization: 0.77, status: 'allowed' }, seven_day: { utilization: 0.57, status: 'allowed' } },
  },
};

test('lerUsoDoPlano lê as janelas de 5h e da semana; sem dado devolve null', () => {
  assert.deepEqual(lerUsoDoPlano(EVENTO_LIMITE.rate_limit_info), { cincoHoras: 0.77, semana: 0.57 });
  assert.deepEqual(lerUsoDoPlano({ rateLimitType: 'five_hour', utilization: 0.2 }), { cincoHoras: 0.2, semana: null });
  assert.equal(lerUsoDoPlano({ status: 'allowed' }), null);
  assert.equal(lerUsoDoPlano(null), null);
});

test('filtro do stream guarda o uso do plano, descarta a conversa e repassa só o resultado', () => {
  const repassado = [];
  const filtro = criarFiltroStream((buf) => repassado.push(buf.toString('utf8')), { limiteLinhaBytes: 1024 * 1024 });
  const linhas = [
    { type: 'system', subtype: 'init', session_id: 's1' },
    EVENTO_LIMITE,
    { type: 'assistant', message: { content: [{ type: 'text', text: 'olá' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(5000) }] } },
    { type: 'result', structured_output: { ok: 'sim' }, total_cost_usd: 0.5 },
  ].map((l) => `${JSON.stringify(l)}\n`).join('');
  // Pedaços quebrados no meio das linhas, como chegam do processo.
  for (let i = 0; i < linhas.length; i += 37) filtro.adicionar(Buffer.from(linhas.slice(i, i + 37), 'utf8'));
  filtro.fim();

  const saida = repassado.join('');
  assert.deepEqual(JSON.parse(saida), { type: 'result', structured_output: { ok: 'sim' }, total_cost_usd: 0.5 });
  assert.deepEqual(filtro.plano(), { cincoHoras: 0.77, semana: 0.57 });
});

test('filtro do stream repassa texto solto e JSON em várias linhas sem mexer', () => {
  const repassado = [];
  const filtro = criarFiltroStream((buf) => repassado.push(buf.toString('utf8')), { limiteLinhaBytes: 1024 });
  filtro.adicionar(Buffer.from('erro: sem login\n{\n  "ok": true\n}'));
  filtro.fim();
  assert.equal(repassado.join(''), 'erro: sem login\n{\n  "ok": true\n}');
  assert.equal(filtro.plano(), null);
});

test('filtro do stream descarta evento gigante sem perder as linhas seguintes', () => {
  const repassado = [];
  const filtro = criarFiltroStream((buf) => repassado.push(buf.toString('utf8')), { limiteLinhaBytes: 100 });
  filtro.adicionar(Buffer.from(`${JSON.stringify({ type: 'user', conteudo: 'y'.repeat(500) })}\n`));
  filtro.adicionar(Buffer.from(`${JSON.stringify({ type: 'result', ok: 1 })}\n`));
  filtro.fim();
  assert.deepEqual(JSON.parse(repassado.join('')), { type: 'result', ok: 1 });
});
