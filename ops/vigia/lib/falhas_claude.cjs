'use strict';
// Entende por que uma chamada do Claude falhou, a partir do texto que ele devolve.
// O motivo decide o que o vigia faz (esperar, desistir, avisar); o texto cru só vai para o log.

// Falhas do Claude inteiro, não do caso: param a rodada e não contam como tentativa do caso.
const MOTIVOS_GERAIS = new Set(['limite_plano', 'sem_acesso', 'instavel', 'configuracao']);
// Processo morto não informa o gasto.
const MOTIVOS_SEM_CUSTO_CONHECIDO = new Set(['cancelado', 'tempo']);

const MOTIVO_POR_SUBTIPO = Object.freeze({
  error_max_budget_usd: 'orcamento',
  error_max_structured_output_retries: 'json_invalido',
});

// A ordem importa: o primeiro que casar vence.
const PADROES = [
  ['sessao_perdida', /no conversation found with session id/i],
  ['sem_acesso', /please run \/login|not logged in|oauth token (?:has )?(?:expired|revoked)|invalid api key|authentication_error|credit balance is too low|out of (?:extra usage|usage credits)|\b401\b/i],
  ['orcamento', /reached maximum budget/i],
  ['limite_plano', /hit your [\w' -]*limit|usage limit|rate limit|limit reached/i],
  ['configuracao', /\bspawn \S+ ENOENT|\bENOSPC\b|no space left on device|\bEACCES\b|unknown (?:option|argument|command)|not a valid json schema|no schema with key or ref|sandbox[^.]*(?:unavailable|not available|cannot start|failed to (?:start|initialize))/i],
  ['instavel', /\bAPI Error:? 5\d\d|overloaded|internal server error|connection error|fetch failed|socket hang up|\bE(?:CONNRESET|CONNREFUSED|TIMEDOUT|NOTFOUND|AI_AGAIN|PIPE)\b/i],
];

const MESES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "resets 10pm (UTC)", "resets 3:30am (America/Sao_Paulo)", "resets Dec 18, 10pm (UTC)".
const REGEX_VOLTA = new RegExp(
  `resets?\\s+(?:at\\s+)?(?:(${MESES.join('|')})[a-z]*\\s+(\\d{1,2})(?:,?\\s+at)?,?\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)(?:\\s*\\(([^)]+)\\))?`,
  'i',
);
const REGEX_VOLTA_EPOCH = /limit reached\|(\d{10})\b/i;
const UM_DIA_MS = 24 * 60 * 60 * 1000;
// Nenhum limite do plano dura mais que isso; acima, o texto foi lido errado.
const MAX_ESPERA_MS = 32 * UM_DIA_MS;
// Hora que acabou de passar é o limite liberando agora, não o de amanhã.
const FOLGA_VOLTA_MS = 60 * 60 * 1000;

function classificarFalha(texto, subtipo) {
  if (MOTIVO_POR_SUBTIPO[subtipo]) return MOTIVO_POR_SUBTIPO[subtipo];
  const encontrado = PADROES.find(([, regex]) => regex.test(String(texto || '')));
  return encontrado ? encontrado[0] : 'falha';
}

// Erro do próprio vigia (fora do Claude): disco cheio ou programa ausente são da instalação; o resto é comum.
function motivoDoErro(texto) {
  // commit_vigia.cjs: a correção tocou arquivo protegido, link ou submódulo.
  if (/correção recusada/.test(String(texto || ''))) return 'recusada';
  return classificarFalha(texto) === 'configuracao' ? 'configuracao' : 'falha';
}

// Data e hora de parede de um instante no fuso indicado (lança RangeError se o fuso não existir).
function partesNoFuso(instante, fuso) {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(instante);
  return Object.fromEntries(partes.map(({ type, value }) => [type, Number(value)]));
}

function instanteNoFuso({ ano, mes, dia, hora, minuto }, fuso) {
  const comoUtc = Date.UTC(ano, mes - 1, dia, hora, minuto);
  const vista = partesNoFuso(new Date(comoUtc), fuso);
  const diferenca = Date.UTC(vista.year, vista.month - 1, vista.day, vista.hour, vista.minute) - comoUtc;
  return new Date(comoUtc - diferenca);
}

// Quando o limite libera, ou null se o texto não disser.
function lerVoltaDoLimite(texto, agora = new Date()) {
  const bruto = String(texto || '');
  const epoch = REGEX_VOLTA_EPOCH.exec(bruto);
  if (epoch) return new Date(Number(epoch[1]) * 1000);

  const achado = REGEX_VOLTA.exec(bruto);
  if (!achado) return null;
  const [, nomeMes, dia, hora12, minuto, periodo, fuso = 'UTC'] = achado;
  try {
    const hoje = partesNoFuso(agora, fuso);
    const mes = nomeMes ? MESES.indexOf(nomeMes.toLowerCase()) + 1 : hoje.month;
    const alvo = {
      // Janeiro lido em dezembro é do ano seguinte.
      ano: mes < hoje.month ? hoje.year + 1 : hoje.year,
      mes,
      dia: nomeMes ? Number(dia) : hoje.day,
      hora: (Number(hora12) % 12) + (periodo.toLowerCase() === 'pm' ? 12 : 0),
      minuto: Number(minuto || 0),
    };
    let volta = instanteNoFuso(alvo, fuso);
    if (!nomeMes && agora.getTime() - volta.getTime() >= FOLGA_VOLTA_MS) volta = new Date(volta.getTime() + UM_DIA_MS);
    const espera = volta.getTime() - agora.getTime();
    return espera > 0 && espera <= MAX_ESPERA_MS ? volta : null;
  } catch {
    // Fuso desconhecido: melhor não saber a hora do que informar a errada.
    return null;
  }
}

// Quanto a chamada pesa no teto do dia: o custo informado ou, se o processo foi morto, o que estava reservado.
function custoAContar(resultado, reservadoUsd) {
  const custo = resultado?.custoUsd;
  if (typeof custo === 'number' && Number.isFinite(custo) && custo > 0) return custo;
  return MOTIVOS_SEM_CUSTO_CONHECIDO.has(resultado?.motivo) ? reservadoUsd : 0;
}

module.exports = { MOTIVOS_GERAIS, classificarFalha, motivoDoErro, lerVoltaDoLimite, custoAContar };
