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

function formatarDolar(valor) {
  return `US$ ${valor.toFixed(2).replace('.', ',')}`;
}

// "A", "A e B", "A, B e C".
function juntarLista(itens) {
  if (itens.length <= 1) return itens.join('');
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

module.exports = { descreverHora, descreverMomento, nomeDoCliente, formatarDolar, juntarLista };
