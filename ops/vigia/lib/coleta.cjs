'use strict';

const PROVEDORES_ERRO = new Set([
  'services_contingency',
  'services_delivery_cancelled',
]);

const MAX_EXEMPLOS_POR_GRUPO = 3;
const LIMITE_PAGINA_N8N = 100;
const MAX_DETALHES_N8N = 50;
const LIMITE_CONSULTA_SUPABASE = 1000;
// Eventos que contam como erro da IA (o retrato do tenant usa o mesmo critério).
const FILTRO_EVENTOS_ERRO =
  '(ai_error.neq."",ai_provider.in.(services_contingency,services_delivery_cancelled))';
const TIMEOUT_PADRAO_MS = 30000;

function normalizarBaseUrl(valor, nome) {
  if (typeof valor !== 'string' || !valor.trim()) {
    throw new Error(`Parâmetro obrigatório ausente: ${nome}`);
  }
  return valor.trim().replace(/\/+$/, '');
}

function exigirTexto(valor, nome) {
  if (typeof valor !== 'string' || !valor.trim()) {
    throw new Error(`Parâmetro obrigatório ausente: ${nome}`);
  }
  return valor.trim();
}

function paraData(valor, nome) {
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) {
    throw new Error(`Data inválida em ${nome}`);
  }
  return data;
}

function extrairDataOpcional(valor) {
  if (!valor) return null;
  const data = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(data.getTime()) ? null : data;
}

function extrairInstanteExecucao(execucao) {
  return (
    extrairDataOpcional(execucao?.stoppedAt) ||
    extrairDataOpcional(execucao?.startedAt)
  );
}

function ordenarExecucoesPorInstanteCrescente(execucoes) {
  return [...execucoes].sort((a, b) => {
    const dataA = extrairInstanteExecucao(a);
    const dataB = extrairInstanteExecucao(b);
    const msA = dataA ? dataA.getTime() : Infinity;
    const msB = dataB ? dataB.getTime() : Infinity;
    return msA - msB;
  });
}

function maiorData(itens, extrairData) {
  let maiorMs = -Infinity;
  for (const item of itens) {
    const data = extrairData(item);
    if (!data) continue;
    const ms = data.getTime();
    if (ms > maiorMs) maiorMs = ms;
  }
  return maiorMs === -Infinity ? null : new Date(maiorMs);
}

function construirMapaTenants(linhasTenants) {
  const mapa = new Map();
  if (!Array.isArray(linhasTenants)) return mapa;
  for (const row of linhasTenants) {
    if (row?.id == null) continue;
    const slug = typeof row?.slug === 'string' ? row.slug.trim() : '';
    if (slug) {
      mapa.set(String(row.id), slug);
    }
  }
  return mapa;
}

// slug -> nome do cadastro, para as mensagens falarem do cliente pelo nome.
function construirNomesClientes(linhasTenants) {
  const pares = (Array.isArray(linhasTenants) ? linhasTenants : [])
    .filter((row) => typeof row?.slug === 'string' && row.slug.trim() && typeof row?.name === 'string' && row.name.trim())
    .map((row) => [row.slug.trim(), row.name.trim()]);
  return Object.fromEntries(pares);
}

function resolverTenantSlug(row, slugPorTenantId) {
  if (row?.tenant_id != null) {
    const slugMapeado = slugPorTenantId?.get(String(row.tenant_id));
    if (slugMapeado) return slugMapeado;
  }
  const slugLinha = typeof row?.tenant_slug === 'string' ? row.tenant_slug.trim() : '';
  if (slugLinha) return slugLinha;
  const tenantId = row?.tenant_id != null ? String(row.tenant_id).trim() : '';
  return tenantId || 'desconhecido';
}

function normalizarTimeoutMs(valor) {
  if (valor === undefined) return TIMEOUT_PADRAO_MS;
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) {
    throw new Error('timeoutMs deve ser um número positivo');
  }
  return valor;
}

function ehErroDeTempo(erro, sinal) {
  return (
    Boolean(sinal?.aborted) ||
    erro?.name === 'TimeoutError' ||
    erro?.name === 'AbortError'
  );
}

async function fetchComTimeout({ fetchImpl, url, opcoes, timeoutMs, servico }) {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    return await fetchImpl(url, { ...opcoes, signal });
  } catch (erro) {
    if (ehErroDeTempo(erro, signal)) {
      throw new Error(`Tempo esgotado ao consultar ${servico}`);
    }
    throw erro;
  }
}

/**
 * Cliente somente leitura (GET) para o PostgREST do Supabase.
 */
function criarClienteSupabase({
  url,
  chave,
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_PADRAO_MS,
}) {
  const baseUrl = normalizarBaseUrl(url, 'url');
  const apiKey = exigirTexto(chave, 'chave');
  const limiteTempoMs = normalizarTimeoutMs(timeoutMs);
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl deve ser uma função');
  }

  async function select(tabela, query = '') {
    const nomeTabela = exigirTexto(tabela, 'tabela');
    const queryLimpa = typeof query === 'string' ? query.replace(/^\?/, '') : '';
    const sufixo = queryLimpa ? `?${queryLimpa}` : '';
    const endpoint = `${baseUrl}/rest/v1/${encodeURIComponent(nomeTabela)}${sufixo}`;

    const resposta = await fetchComTimeout({
      fetchImpl,
      url: endpoint,
      opcoes: {
        method: 'GET',
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
      },
      timeoutMs: limiteTempoMs,
      servico: 'Supabase',
    });

    if (!resposta.ok) {
      throw new Error(`Falha ao consultar Supabase (${nomeTabela}): HTTP ${resposta.status}`);
    }

    const dados = await resposta.json();
    if (!Array.isArray(dados)) {
      throw new Error(`Resposta inesperada do Supabase (${nomeTabela}): esperado array`);
    }
    return dados;
  }

  return Object.freeze({ select });
}

async function buscarDetalheExecucao({ base, id, headers, fetchImpl, timeoutMs }) {
  const endpoint = `${base}/api/v1/executions/${encodeURIComponent(String(id))}?includeData=true`;
  try {
    const resposta = await fetchComTimeout({
      fetchImpl,
      url: endpoint,
      opcoes: { method: 'GET', headers },
      timeoutMs,
      servico: 'n8n',
    });
    if (!resposta.ok) {
      return null;
    }
    const detalhe = await resposta.json();
    return detalhe && typeof detalhe === 'object' ? detalhe : null;
  } catch {
    return null;
  }
}

/**
 * Cliente somente leitura (GET) para listar execuções com erro no n8n.
 */
function criarClienteN8n({
  baseUrl,
  chave,
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_PADRAO_MS,
}) {
  const base = normalizarBaseUrl(baseUrl, 'baseUrl');
  const apiKey = exigirTexto(chave, 'chave');
  const limiteTempoMs = normalizarTimeoutMs(timeoutMs);
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl deve ser uma função');
  }

  const headers = {
    'X-N8N-API-KEY': apiKey,
    Accept: 'application/json',
  };

  async function execucoesComErro(desde) {
    const desdeMs = paraData(desde, 'desde').getTime();
    const novas = [];
    const cursoresVistos = new Set();
    let cursor = null;

    while (true) {
      const sufixoCursor = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const endpoint = `${base}/api/v1/executions?status=error&limit=${LIMITE_PAGINA_N8N}${sufixoCursor}`;

      const resposta = await fetchComTimeout({
        fetchImpl,
        url: endpoint,
        opcoes: { method: 'GET', headers },
        timeoutMs: limiteTempoMs,
        servico: 'n8n',
      });

      if (!resposta.ok) {
        throw new Error(`Falha ao consultar execuções no n8n: HTTP ${resposta.status}`);
      }

      const corpo = await resposta.json();
      const lista = Array.isArray(corpo?.data) ? corpo.data : [];
      let passouDeDesde = false;

      for (const execucao of lista) {
        const quando = extrairInstanteExecucao(execucao);
        if (!quando) continue;
        if (quando.getTime() > desdeMs) {
          novas.push(execucao);
        } else {
          passouDeDesde = true;
        }
      }

      const proximoCursor = corpo?.nextCursor || null;
      if (
        passouDeDesde ||
        !proximoCursor ||
        lista.length === 0 ||
        cursoresVistos.has(proximoCursor)
      ) {
        break;
      }
      cursoresVistos.add(proximoCursor);
      cursor = proximoCursor;
    }

    // Ordena por instante crescente antes de fatiar os 50 detalhes,
    // evitando que a marca d'água pule execuções mais antigas.
    const novasOrdenadas = ordenarExecucoesPorInstanteCrescente(novas);

    // Busca detalhes apenas das execuções novas, uma por vez, respeitando o teto por chamada
    const resultado = [];
    let detalhesBuscados = 0;

    for (const execucao of novasOrdenadas) {
      if (detalhesBuscados >= MAX_DETALHES_N8N || execucao?.id == null) {
        resultado.push({ ...execucao, data: null });
        continue;
      }

      detalhesBuscados += 1;
      const detalhe = await buscarDetalheExecucao({
        base,
        id: execucao.id,
        headers,
        fetchImpl,
        timeoutMs: limiteTempoMs,
      });

      // Falha no detalhe (404, tempo esgotado, etc.) gera ocorrência sem detalhe sem derrubar a coleta
      resultado.push(detalhe ? { ...execucao, ...detalhe } : { ...execucao, data: null });
    }

    return resultado;
  }

  return Object.freeze({ execucoesComErro });
}

function extrairCodigoEvento(aiError, aiProvider) {
  const erroLimpo = typeof aiError === 'string' ? aiError.trim() : '';
  if (erroLimpo) {
    const indiceDoisPontos = erroLimpo.indexOf(':');
    const prefixo = indiceDoisPontos >= 0 ? erroLimpo.slice(0, indiceDoisPontos).trim() : erroLimpo;
    return prefixo || erroLimpo;
  }
  if (typeof aiProvider === 'string' && PROVEDORES_ERRO.has(aiProvider)) {
    return aiProvider;
  }
  return null;
}

const ROTA_SUPRESSAO = '/rest/v1/rpc/magia_turn_suppression_status';

// Erros que o próprio sistema já resolve: a fila vai tentar o turno de novo (se as tentativas
// acabarem, ele cai em revisão e aparece pela fila), ou um atendente assumiu a conversa e o banco
// recusou a IA com HTTP 400 na checagem de supressão — a IA ficar calada é o comportamento certo.
function ehErroJaResolvido(row) {
  if (String(row?.retry_queued) === 'true') return true;
  return row?.rota_falha === ROTA_SUPRESSAO
    && String(row?.ai_error || '').trim() === 'Request failed with status code 400';
}

function mapearEvento(row, desdeMs, slugPorTenantId) {
  const codigo = extrairCodigoEvento(row?.ai_error, row?.ai_provider);
  if (!codigo || ehErroJaResolvido(row)) return null;

  const quando = extrairDataOpcional(row?.created_at);
  if (!quando || quando.getTime() <= desdeMs) return null;

  const tenant = resolverTenantSlug(row, slugPorTenantId);
  const ocorrencia = {
    origem: 'evento',
    tenant,
    assinatura: `${tenant}:${codigo}`,
    quando,
    detalhe: {
      id: row.id ?? null,
      tenant_id: row.tenant_id ?? null,
      ai_provider: row.ai_provider ?? null,
      ai_error: row.ai_error ?? null,
      message_text: row.message_text ?? null,
    },
  };
  if (row.external_conversation_id) {
    ocorrencia.conversa = row.external_conversation_id;
  }
  return ocorrencia;
}

function mapearFila(row, desdeMs, slugPorTenantId) {
  if (row?.phase && row.phase !== 'review') return null;

  const quando = extrairDataOpcional(row?.updated_at);
  if (!quando || quando.getTime() <= desdeMs) return null;

  const tenant = resolverTenantSlug(row, slugPorTenantId);
  const ocorrencia = {
    origem: 'fila',
    tenant,
    assinatura: `${tenant}:turno_em_revisao`,
    quando,
    detalhe: {
      tenant_id: row.tenant_id ?? null,
      channel_type: row.channel_type ?? null,
      phase: row.phase ?? 'review',
    },
  };
  if (row.chat_id) {
    ocorrencia.conversa = row.chat_id;
  }
  return ocorrencia;
}

function mapearExecucaoN8n(exec, desdeMs) {
  const quando = extrairInstanteExecucao(exec);
  if (!quando || quando.getTime() <= desdeMs) return null;

  const erro = exec?.data?.resultError || exec?.data?.resultData?.error || {};
  const workflowId = exec?.workflowId || 'desconhecido';
  const no = erro?.node?.name || exec?.data?.resultData?.lastNodeExecuted || 'desconhecido';
  const mensagemBruta = typeof erro?.message === 'string' ? erro.message : '';
  const primeiraLinha = mensagemBruta.split(/\r?\n/)[0].trim() || 'erro_sem_mensagem';

  const ocorrencia = {
    origem: 'n8n',
    tenant: null,
    assinatura: `n8n:${workflowId}:${no}:${primeiraLinha}`,
    quando,
    detalhe: {
      workflowId: exec?.workflowId ?? null,
      node: no,
      message: mensagemBruta || null,
    },
  };
  if (exec?.id != null) {
    ocorrencia.execucaoId = String(exec.id);
  }
  return ocorrencia;
}

// Falha de rede/DNS (mensagens do n8n e códigos do Node). Um tropeço isolado se resolve na próxima
// execução; só vale olhar quando várias caem na mesma rodada, e aí como um caso único.
const PADRAO_REDE_INSTAVEL = new RegExp([
  'EAI_AGAIN', 'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNABORTED', 'EPIPE', 'socket hang up',
  'DNS server returned an error', 'connection to the server was closed unexpectedly',
  'service refused the connection', 'connection timed out',
].join('|'), 'i');
const MIN_FALHAS_REDE_PARA_CASO = 3;
const ASSINATURA_REDE_INSTAVEL = 'n8n:rede_instavel';

function ehFalhaDeRede(ocorrencia) {
  return ocorrencia.origem === 'n8n' && PADRAO_REDE_INSTAVEL.test(String(ocorrencia.detalhe?.message || ''));
}

// Tira os tropeços de rede isolados; três ou mais na rodada viram um caso só de rede instável.
function tratarFalhasDeRede(ocorrencias) {
  const deRede = ocorrencias.filter(ehFalhaDeRede);
  const demais = ocorrencias.filter((oc) => !ehFalhaDeRede(oc));
  if (deRede.length < MIN_FALHAS_REDE_PARA_CASO) return demais;
  return [...demais, ...deRede.map((oc) => ({ ...oc, assinatura: ASSINATURA_REDE_INSTAVEL }))];
}

/**
 * Calcula se alguma fonte truncou e a marca d'água segura (menor último instante entre fontes truncadas).
 */
function calcularTruncamento({ eventosBrutos, filaBruta, execucoesBrutas }) {
  const eventosTruncado = eventosBrutos.length >= LIMITE_CONSULTA_SUPABASE;
  const filaTruncada = filaBruta.length >= LIMITE_CONSULTA_SUPABASE;
  const execucoesComId = execucoesBrutas.filter((exec) => exec?.id != null);
  const n8nTruncado = execucoesComId.length > MAX_DETALHES_N8N;

  const truncado = eventosTruncado || filaTruncada || n8nTruncado;
  if (!truncado) {
    return { truncado: false, ateQuando: null };
  }

  const ultimosDasTruncadas = [];
  if (eventosTruncado) {
    const ultimo = maiorData(eventosBrutos, (row) => extrairDataOpcional(row?.created_at));
    if (ultimo) ultimosDasTruncadas.push(ultimo);
  }
  if (filaTruncada) {
    const ultimo = maiorData(filaBruta, (row) => extrairDataOpcional(row?.updated_at));
    if (ultimo) ultimosDasTruncadas.push(ultimo);
  }
  if (n8nTruncado) {
    const ordenadas = ordenarExecucoesPorInstanteCrescente(execucoesComId);
    const ultimo = maiorData(
      ordenadas.slice(0, MAX_DETALHES_N8N),
      extrairInstanteExecucao,
    );
    if (ultimo) ultimosDasTruncadas.push(ultimo);
  }

  if (ultimosDasTruncadas.length === 0) {
    return { truncado: true, ateQuando: null };
  }

  const menorMs = Math.min(...ultimosDasTruncadas.map((data) => data.getTime()));
  return { truncado: true, ateQuando: new Date(menorMs) };
}

/**
 * Coleta ocorrências de erro em channel_events, conversation_turn_queue e n8n.
 */
async function coletarErros({ supabase, n8n, desde }) {
  const desdeData = paraData(desde, 'desde');
  const desdeMs = desdeData.getTime();
  const desdeIsoCodificado = encodeURIComponent(desdeData.toISOString());

  const filtroOrEventos = encodeURIComponent(FILTRO_EVENTOS_ERRO);
  const queryEventos = [
    'select=id,tenant_id,tenant_slug,external_conversation_id,created_at,ai_provider,ai_error,message_text,'
      + 'retry_queued:raw_payload->>retry_queued,rota_falha:raw_payload->http_failure->>route',
    `created_at=gt.${desdeIsoCodificado}`,
    `or=${filtroOrEventos}`,
    'order=created_at.asc',
    `limit=${LIMITE_CONSULTA_SUPABASE}`,
  ].join('&');

  const queryFila = [
    'select=tenant_id,channel_type,chat_id,phase,updated_at',
    'phase=eq.review',
    `updated_at=gt.${desdeIsoCodificado}`,
    'order=updated_at.asc',
    `limit=${LIMITE_CONSULTA_SUPABASE}`,
  ].join('&');

  const [tenantsBrutos, eventosBrutos, filaBruta, execucoesBrutas] = await Promise.all([
    supabase.select('tenants', 'select=id,slug,name'),
    supabase.select('channel_events', queryEventos),
    supabase.select('conversation_turn_queue', queryFila),
    n8n.execucoesComErro(desdeData),
  ]);

  const slugPorTenantId = construirMapaTenants(tenantsBrutos);
  const { truncado, ateQuando } = calcularTruncamento({
    eventosBrutos,
    filaBruta,
    execucoesBrutas,
  });

  const ocorrencias = [];
  for (const row of eventosBrutos) {
    const oc = mapearEvento(row, desdeMs, slugPorTenantId);
    if (oc) ocorrencias.push(oc);
  }
  for (const row of filaBruta) {
    const oc = mapearFila(row, desdeMs, slugPorTenantId);
    if (oc) ocorrencias.push(oc);
  }
  for (const exec of execucoesBrutas) {
    const oc = mapearExecucaoN8n(exec, desdeMs);
    if (oc) ocorrencias.push(oc);
  }

  return {
    ocorrencias: tratarFalhasDeRede(ocorrencias), truncado, ateQuando, nomes: construirNomesClientes(tenantsBrutos),
  };
}

/**
 * Agrupa ocorrências por tenant e assinatura, mantendo até 3 exemplos e a data mais recente.
 */
function agruparPorAssinatura(ocorrencias) {
  const grupos = new Map();

  for (const ocorrencia of ocorrencias) {
    const tenant = ocorrencia.tenant ?? null;
    const chaveTenant = tenant === null ? '\x01null' : String(tenant);
    const chave = `${chaveTenant}\0${ocorrencia.assinatura}`;
    const quando = paraData(ocorrencia.quando, 'ocorrencia.quando');
    const existente = grupos.get(chave);

    if (!existente) {
      grupos.set(chave, {
        tenant,
        assinatura: ocorrencia.assinatura,
        ocorrencias: 1,
        exemplos: [ocorrencia],
        ultimo: quando,
      });
      continue;
    }

    existente.ocorrencias += 1;
    if (existente.exemplos.length < MAX_EXEMPLOS_POR_GRUPO) {
      existente.exemplos.push(ocorrencia);
    }
    if (quando.getTime() > existente.ultimo.getTime()) {
      existente.ultimo = quando;
    }
  }

  return Array.from(grupos.values()).sort(
    (a, b) => b.ultimo.getTime() - a.ultimo.getTime(),
  );
}

module.exports = {
  FILTRO_EVENTOS_ERRO,
  criarClienteSupabase,
  criarClienteN8n,
  coletarErros,
  agruparPorAssinatura,
};
