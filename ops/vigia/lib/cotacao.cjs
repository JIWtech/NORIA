'use strict';
// Cotação do dólar para mostrar custo em reais: PTAX de venda do Banco Central (API pública, sem chave).
// Uma busca por dia no processo; sem resposta, vale NORIA_VIGIA_COTACAO_DOLAR (ou 5,50) e tenta de novo em 1 hora.

const { COTACAO_PADRAO } = require('./linguagem.cjs');

const URL_PTAX = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/'
  + 'CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)';
const NOVA_TENTATIVA_MS = 60 * 60 * 1000;
const UMA_SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
const FORMATADOR_DIA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Compartilhado pela checagem e pela conversa (mesmo processo).
const cacheDoProcesso = {};

// Aceita "5,10" ou 5.1; fora de 1..20 não é cotação de dólar.
function lerCotacaoValida(valor) {
  const numero = typeof valor === 'string' ? Number(valor.trim().replace(',', '.')) : valor;
  return typeof numero === 'number' && Number.isFinite(numero) && numero >= 1 && numero <= 20 ? numero : null;
}

function cotacaoReserva(env) {
  return lerCotacaoValida(env?.NORIA_VIGIA_COTACAO_DOLAR) ?? COTACAO_PADRAO;
}

// "YYYY-MM-DD" em Brasília.
function diaEmBrasilia(data) {
  return FORMATADOR_DIA.format(data);
}

// O Banco Central quer MM-DD-AAAA.
function dataDoBcb(data) {
  const [ano, mes, dia] = diaEmBrasilia(data).split('-');
  return `${mes}-${dia}-${ano}`;
}

// Última semana: fim de semana e feriado não têm PTAX, e vale a mais recente.
function montarUrlPtax(agora) {
  const inicio = dataDoBcb(new Date(agora.getTime() - UMA_SEMANA_MS));
  const fim = dataDoBcb(agora);
  return `${URL_PTAX}?@dataInicial='${inicio}'&@dataFinalCotacao='${fim}'&$format=json&$select=cotacaoVenda,dataHoraCotacao`;
}

async function buscarPtax({ fetchImpl, agora, timeoutMs }) {
  const controller = new AbortController();
  const temporizador = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resposta = await fetchImpl(montarUrlPtax(agora), { signal: controller.signal });
    if (!resposta?.ok) throw new Error(`Banco Central respondeu ${resposta?.status}`);
    const corpo = await resposta.json();
    const cotacoes = Array.isArray(corpo?.value) ? corpo.value : [];
    const valor = lerCotacaoValida(cotacoes.at(-1)?.cotacaoVenda);
    if (valor === null) throw new Error('resposta sem cotação válida');
    return valor;
  } finally {
    clearTimeout(temporizador);
  }
}

function criarCotacaoDolar({
  fetchImpl = globalThis.fetch,
  env = process.env,
  agora = () => new Date(),
  cache = cacheDoProcesso,
  aoLog = () => {},
  timeoutMs = TIMEOUT_MS,
} = {}) {
  return async function cotacaoDolar() {
    const instante = agora();
    const dia = diaEmBrasilia(instante);
    if (cache.dia === dia && cache.valor) return cache.valor;
    if (cache.falhouEm && instante.getTime() - cache.falhouEm < NOVA_TENTATIVA_MS) return cotacaoReserva(env);
    try {
      const valor = await buscarPtax({ fetchImpl, agora: instante, timeoutMs });
      Object.assign(cache, { dia, valor, falhouEm: null });
      return valor;
    } catch (erro) {
      cache.falhouEm = instante.getTime();
      const reserva = cotacaoReserva(env);
      aoLog(`[vigia] cotação do dólar indisponível (${erro?.message || erro}); usando ${reserva}`);
      return reserva;
    }
  };
}

module.exports = { criarCotacaoDolar, montarUrlPtax, lerCotacaoValida };
