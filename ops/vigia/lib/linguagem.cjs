'use strict';
// Como o vigia fala de clientes, horas e valores no grupo.

const FUSO_GRUPO = 'America/Sao_Paulo';
const UM_DIA_MS = 24 * 60 * 60 * 1000;

const FORMATADOR_MOMENTO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO_GRUPO, day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23',
});

function lerData(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const data = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(data.getTime()) ? null : data;
}

function partesLocais(data) {
  return Object.fromEntries(FORMATADOR_MOMENTO.formatToParts(data).map(({ type, value }) => [type, value]));
}

function diaDoCalendario({ year, month, day }) {
  return Date.UTC(Number(year), Number(month) - 1, Number(day)) / UM_DIA_MS;
}

// "19h" ou "19h30", no horário de Brasília.
function descreverHora(valor) {
  const data = lerData(valor);
  if (!data) return '';
  const { hour, minute } = partesLocais(data);
  return `${Number(hour)}h${minute === '00' ? '' : minute}`;
}

// "hoje às 19h", "ontem às 14h05", "amanhã às 2h30" ou "dia 18/12 às 19h".
function descreverMomento(valor, agora = new Date()) {
  const data = lerData(valor);
  const referencia = lerData(agora);
  if (!data || !referencia) return '';
  const local = partesLocais(data);
  const distancia = diaDoCalendario(local) - diaDoCalendario(partesLocais(referencia));
  const dia = { '-1': 'ontem', 0: 'hoje', 1: 'amanhã' }[distancia] || `dia ${local.day}/${local.month}`;
  const hora = descreverHora(data);
  return `${dia} ${hora.startsWith('1h') ? 'à' : 'às'} ${hora}`;
}

// Nome do cadastro; sem ele, o slug arrumado. Vazio quando o erro não é de um cliente.
function nomeDoCliente(slug, nomes = {}) {
  if (typeof slug !== 'string' || !slug.trim() || slug === 'infraestrutura' || slug === 'desconhecido') return '';
  const cadastrado = nomes?.[slug];
  if (typeof cadastrado === 'string' && cadastrado.trim()) return cadastrado.trim();
  if (/\s/.test(slug.trim())) return slug.trim();
  return slug.trim().split(/[_-]+/).filter(Boolean)
    .map((parte) => parte[0].toUpperCase() + parte.slice(1))
    .join(' ');
}

// Dólar → real quando a cotação do dia não chegou (lib/cotacao.cjs busca a PTAX).
const COTACAO_PADRAO = 5.5;
const FORMATADOR_REAL = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function numeroValido(valor) {
  return typeof valor === 'number' && Number.isFinite(valor);
}

function cotacaoOuPadrao(cotacao) {
  return numeroValido(cotacao) && cotacao > 0 ? cotacao : COTACAO_PADRAO;
}

// Valor em dólar mostrado em reais: "R$ 2,10".
function formatarReal(usd, cotacao) {
  return `R$ ${FORMATADOR_REAL.format(usd * cotacaoOuPadrao(cotacao))}`;
}

// 0.256 → "26%"; parte pequena (mas não zero) → "menos de 1%".
function formatarPorcentagem(fracao) {
  const pct = fracao * 100;
  return pct > 0 && pct < 0.5 ? 'menos de 1%' : `${Math.round(pct)}%`;
}

// "A", "A e B", "A, B e C".
function juntarLista(itens) {
  if (itens.length <= 1) return itens.join('');
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

// Rodapé de custo de uma análise. Ex.: "Gastei R$ 5,00 nessa análise · 5% do teto do dia (usado hoje: 25%)
// · plano do Claude: 77% da janela de 5h e 57% da semana." Partes sem dado ficam de fora; sem custo, "".
function descreverCusto({ custoUsd, cotacao, tetoDiaUsd, gastoHojeUsd, plano } = {}) {
  if (!numeroValido(custoUsd)) return '';
  const partes = [`Gastei ${formatarReal(custoUsd, cotacao)} nessa análise`];
  if (numeroValido(tetoDiaUsd) && tetoDiaUsd > 0) {
    const hoje = numeroValido(gastoHojeUsd) ? ` (usado hoje: ${formatarPorcentagem(gastoHojeUsd / tetoDiaUsd)})` : '';
    partes.push(`${formatarPorcentagem(custoUsd / tetoDiaUsd)} do teto do dia${hoje}`);
  }
  const janelas = [
    numeroValido(plano?.cincoHoras) && `${formatarPorcentagem(plano.cincoHoras)} da janela de 5h`,
    numeroValido(plano?.semana) && `${formatarPorcentagem(plano.semana)} da semana`,
  ].filter(Boolean);
  if (janelas.length > 0) partes.push(`plano do Claude: ${juntarLista(janelas)}`);
  return `${partes.join(' · ')}.`;
}

module.exports = {
  descreverHora, descreverMomento, nomeDoCliente, juntarLista,
  COTACAO_PADRAO, formatarReal, formatarPorcentagem, descreverCusto,
};
