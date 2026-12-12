'use strict';

// Retrato de um tenant para a conversa da IA: montado pelo serviço (que tem as chaves),
// só com leituras e sempre filtrado pelo tenant. A IA recebe números e rótulos, nunca acesso ao banco.

const { FILTRO_EVENTOS_ERRO } = require('./coleta.cjs');
const { mascarar } = require('./relatorio.cjs');
const { ocultarSegredos } = require('./sanitizar.cjs');

const REGEX_SLUG = /^[a-z0-9_]{2,60}$/;
const HORAS_PADRAO = 24;
const HORAS_MAXIMAS = 168;
// Mesmo teto de linhas da coleta (o PostgREST costuma limitar a 1000 por resposta).
const LIMITE_LINHAS = 1000;
const MAX_TRECHOS = 3;
const TAMANHO_TRECHO = 200;
const FUSO_MS = -3 * 60 * 60 * 1000;
const STATUS_CASO_ABERTO = new Set(['pendente', 'em_ajuste', 'aprovada']);

function erroTenantDesconhecido(slug) {
  const erro = new Error(`Tenant desconhecido: ${String(slug).slice(0, 60)}`);
  erro.code = 'TENANT_DESCONHECIDO';
  return erro;
}

function limitarHoras(valor) {
  const numero = Math.trunc(Number(valor));
  if (!Number.isFinite(numero)) return HORAS_PADRAO;
  return Math.min(HORAS_MAXIMAS, Math.max(1, numero));
}

// Dia no horário de Brasília (UTC−3, sem horário de verão).
function diaLocal(iso) {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  return new Date(ms + FUSO_MS).toISOString().slice(0, 10);
}

function contarPor(linhas, chaveFn) {
  const contagem = {};
  for (const linha of linhas) {
    const chave = chaveFn(linha);
    if (!chave) continue;
    contagem[chave] = (contagem[chave] || 0) + 1;
  }
  return contagem;
}

function tipoErro(evento) {
  if (evento.ai_provider === 'services_contingency' || evento.ai_provider === 'services_delivery_cancelled') {
    return evento.ai_provider;
  }
  return 'ai_error';
}

async function resolverTenantId(supabase, slug) {
  if (typeof slug !== 'string' || !REGEX_SLUG.test(slug)) throw erroTenantDesconhecido(slug);
  const linhas = await supabase.select('tenants', `select=id,slug&slug=eq.${slug}&limit=1`);
  const id = linhas[0]?.id;
  if (typeof id !== 'string' || !id) throw erroTenantDesconhecido(slug);
  return id;
}

function consulta(colunas, tenantId, campoData, de, extras = []) {
  return [
    `select=${colunas}`,
    `tenant_id=eq.${tenantId}`,
    `${campoData}=gte.${encodeURIComponent(de)}`,
    ...extras,
    `limit=${LIMITE_LINHAS}`,
  ].join('&');
}

function casosDoEstado(estado, slug, deMs) {
  const correcoes = Array.isArray(estado?.correcoes) ? estado.correcoes : [];
  const doTenant = correcoes.filter((c) => c && c.tenant === slug);
  return {
    casosVigia: doTenant
      .filter((c) => STATUS_CASO_ABERTO.has(c.status))
      .map((c) => ({ codigo: c.codigo, status: c.status, criadaEm: c.criadaEm })),
    publicacoesRecentes: doTenant
      .filter((c) => c.status === 'publicada' && new Date(c.concluidaEm).getTime() >= deMs)
      .map((c) => ({ codigo: c.codigo, concluidaEm: c.concluidaEm })),
  };
}

async function montarRetrato({
  supabase,
  slug,
  periodoHoras = HORAS_PADRAO,
  agora = new Date(),
  estado = null,
  marcas = {},
  montarFichaFn = null,
  repoDir,
  segredos = [],
} = {}) {
  const tenantId = await resolverTenantId(supabase, slug);
  const horas = limitarHoras(periodoHoras);
  const deMs = agora.getTime() - horas * 60 * 60 * 1000;
  const de = new Date(deMs).toISOString();

  // A agenda é opcional: tenant sem o módulo (ou tabela inacessível) não derruba o retrato.
  const agendaPromessa = supabase
    .select('appointments', consulta('created_at', tenantId, 'created_at', de))
    .catch(() => null);

  const [conversas, mensagens, eventos, erros, fila, agenda] = await Promise.all([
    supabase.select('conversations', consulta('created_at', tenantId, 'created_at', de)),
    supabase.select('messages', consulta('created_at,direction', tenantId, 'created_at', de)),
    supabase.select('conversation_events', consulta('event_type,created_at', tenantId, 'created_at', de)),
    supabase.select(
      'channel_events',
      consulta('created_at,ai_provider,ai_error,message_text', tenantId, 'created_at', de, [
        `or=${encodeURIComponent(FILTRO_EVENTOS_ERRO)}`,
        'order=created_at.desc',
      ]),
    ),
    supabase.select('conversation_turn_queue', consulta('phase,updated_at', tenantId, 'updated_at', de, ['phase=eq.review'])),
    agendaPromessa,
  ]);

  const mensagensPorDia = {};
  for (const m of mensagens) {
    const dia = diaLocal(m.created_at);
    if (!dia || (m.direction !== 'inbound' && m.direction !== 'outbound')) continue;
    mensagensPorDia[dia] = mensagensPorDia[dia] || { entrada: 0, saida: 0 };
    mensagensPorDia[dia][m.direction === 'inbound' ? 'entrada' : 'saida'] += 1;
  }

  const trechosErro = erros
    .map((e) => e.message_text || e.ai_error)
    .filter((texto) => typeof texto === 'string' && texto.trim())
    .slice(0, MAX_TRECHOS)
    .map((texto) => mascarar(ocultarSegredos(texto, segredos)).slice(0, TAMANHO_TRECHO));

  let ficha = null;
  if (typeof montarFichaFn === 'function') {
    try {
      ficha = montarFichaFn({ raiz: repoDir, slug, marcas });
    } catch {
      ficha = null;
    }
  }

  const truncado = [conversas, mensagens, eventos, erros, fila, agenda || []].some(
    (linhas) => linhas.length >= LIMITE_LINHAS,
  );

  return {
    tenant: slug,
    periodo: { de, ate: agora.toISOString(), horas },
    conversasPorDia: contarPor(conversas, (c) => diaLocal(c.created_at)),
    mensagensPorDia,
    eventosPorTipo: contarPor(eventos, (e) => (typeof e.event_type === 'string' ? e.event_type : null)),
    errosPorTipo: contarPor(erros, tipoErro),
    turnosEmRevisao: fila.length,
    agendamentosCriados: agenda === null ? null : agenda.length,
    ...casosDoEstado(estado, slug, deMs),
    marcas,
    ficha,
    trechosErro,
    truncado,
  };
}

module.exports = { montarRetrato, LIMITE_LINHAS, HORAS_MAXIMAS };
