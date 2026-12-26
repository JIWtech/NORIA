async function main(helpers) {
  const input = typeof $json.body === 'string' ? JSON.parse($json.body || '{}') : ($json.body || $json);
  const headers = $json.headers || {};

  function env(name, fallback = '') {
    let envValue = '';
    let varsValue = '';
    try { envValue = $env[name] || ''; } catch (error) {}
    try { varsValue = $vars?.[name] || ''; } catch (error) {}
    return envValue || varsValue || fallback;
  }

  function required(value, label) {
    if (value === undefined || value === null || String(value).trim() === '') {
      throw new Error(label + ' obrigatorio');
    }
    return String(value).trim();
  }

// >>> shared_tenant_credentials
// Nome do cliente nas variáveis de ambiente do n8n (EVOLUTION_API_KEY_ARTE_BRONZE) e chave do Gemini do cliente
// (GEMINI_API_KEY_<CLIENTE>), senão a geral. Usa o env de cada nó; a chave nunca vem do banco.
function envSuffix(tenantSlug) { return String(tenantSlug || '').toUpperCase().replace(/[^A-Z0-9]/g, '_'); }
function geminiKeyFor(tenantSlug) {
  const suffix = envSuffix(tenantSlug);
  return (suffix && env('GEMINI_API_KEY_' + suffix)) || env('GEMINI_API_KEY');
}
// WhatsApp (Evolution) só do próprio cliente, sem valor geral de reserva: nunca envia pelo número de outro.
function evolutionFor(tenantSlug) {
  const suffix = envSuffix(tenantSlug);
  return { baseUrl: env('EVOLUTION_API_URL_' + suffix).replace(/\/$/, ''), apiKey: env('EVOLUTION_API_KEY_' + suffix), instance: env('EVOLUTION_INSTANCE_' + suffix) };
}
// <<< shared_tenant_credentials

  function bearerToken() {
    const header = headers.authorization || headers.Authorization || input.authorization || '';
    const match = String(header).match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : String(input.access_token || '').trim();
  }

  function supabaseConfig() {
    const supabaseUrl = env('SUPABASE_URL').replace(/\/$/, '');
    const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = env('SUPABASE_ANON_KEY') || serviceKey;
    if (!supabaseUrl || !serviceKey) throw new Error('SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY precisam estar configurados no n8n');
    return { supabaseUrl, serviceKey, anonKey };
  }

  function serviceHeaders(prefer) {
    const { serviceKey } = supabaseConfig();
    return {
      'Content-Type': 'application/json',
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      ...(prefer ? { Prefer: prefer } : {}),
    };
  }

// >>> shared_http_exchange
// Chamada HTTP dos motores, do Roteador e dos disparadores. O erro do helper do n8n chega ao nó de código sem status nem
// corpo; por isso a resposta é pedida inteira e o erro é montado aqui, com o que o serviço respondeu. Projetado pelo build;
// edite aqui e copie para as regiões (ver scripts/lib/shared_regions.cjs).
async function httpExchange(httpHelpers, options) {
  const response = await httpHelpers.httpRequest({ ...options, returnFullResponse: true, ignoreHttpStatusErrors: true });
  const complete = response && typeof response === 'object' && Number.isInteger(response.statusCode) && 'body' in response;
  if (!complete) return response;
  if (response.statusCode < 400) return response.body;
  const error = new Error('Request failed with status code ' + response.statusCode);
  error.statusCode = response.statusCode;
  error.response = { status: response.statusCode, headers: response.headers || {}, data: response.body };
  error.message = supabaseRaisedToken(error) || error.message;
  throw error;
}

// The exception token a database function raised (PostgREST answers RAISE EXCEPTION with HTTP 400), so a failed
// call is recorded by its contract error instead of the HTTP client's generic message. Only our own uppercase tokens.
function supabaseRaisedToken(error) {
  const candidates = [error?.response?.data, error?.response?.body, error?.error,
    error?.cause?.response?.data, error?.cause?.response?.body, error?.context?.data];
  for (let data of candidates) {
    if (typeof data === 'string' && data.length <= 16384) {
      try { data = JSON.parse(data); } catch { continue; }
    }
    const message = data && typeof data === 'object' ? data.message : null;
    if (typeof message === 'string' && /^[A-Z][A-Z0-9_:]{5,80}$/.test(message)) return message;
  }
  return '';
}
// <<< shared_http_exchange

  async function httpJson(method, url, headers = {}, payload = null) {
    return await httpExchange(helpers, {
      method,
      url,
      headers,
      ...(payload === null ? {} : { body: payload }),
      json: true,
      timeout: 15000,
    });
  }

  async function validateUserSession() {
    const token = bearerToken();
    if (!token) throw new Error('Authorization Bearer ausente');
    const { supabaseUrl, anonKey } = supabaseConfig();
    const user = await httpJson('GET', supabaseUrl + '/auth/v1/user', {
      apikey: anonKey,
      Authorization: 'Bearer ' + token,
    });
    if (!user?.id) throw new Error('Sessao Supabase invalida');
    return user;
  }

  async function loadTenant(tenantSlug) {
    const { supabaseUrl } = supabaseConfig();
    const rows = await httpJson(
      'GET',
      supabaseUrl + '/rest/v1/tenants?select=id,slug,name,industry,status&slug=eq.' + encodeURIComponent(tenantSlug) + '&limit=1',
      serviceHeaders(),
    );
    const tenant = Array.isArray(rows) ? rows[0] : null;
    if (!tenant) throw new Error('Tenant nao encontrado: ' + tenantSlug);
    if (tenant.status && !['active', 'trial', 'pilot', 'Piloto'].includes(String(tenant.status))) {
      throw new Error('Tenant inativo: ' + tenantSlug);
    }
    return tenant;
  }

  async function assertTenantMember(userId, tenantId, allowedRoles = ['owner', 'admin', 'manager', 'agent', 'operator']) {
    const { supabaseUrl } = supabaseConfig();
    const rows = await httpJson(
      'GET',
      supabaseUrl
        + '/rest/v1/tenant_members?select=role,status&tenant_id=eq.' + encodeURIComponent(tenantId)
        + '&user_id=eq.' + encodeURIComponent(userId)
        + '&status=eq.active&limit=1',
      serviceHeaders(),
    );
    const membership = Array.isArray(rows) ? rows[0] : null;
    if (!membership) throw new Error('Usuario sem permissao para este tenant');
    if (!allowedRoles.includes(String(membership.role))) {
      throw new Error('Role sem permissao para enviar mensagens');
    }
    return membership;
  }

  function tokenFor(tenantSlug, channelType) {
    const suffix = envSuffix(tenantSlug);
    if (channelType === 'telegram') return env('TELEGRAM_BOT_TOKEN_' + suffix);
    if (channelType === 'instagram' || channelType === 'instagram_direct') return env('INSTAGRAM_PAGE_ACCESS_TOKEN_' + suffix);
    return '';
  }

  async function insertEvent(event) {
    const { supabaseUrl, anonKey } = supabaseConfig();
    if (event.channel_type === 'whatsapp' && (event.sender_type === 'human'
      || ['conversation_closed', 'conversation_assigned', 'resume_ai', 'appointment_payment_confirmed', 'manual_reply', 'handoff_requested'].includes(event.service))) {
      let saved;
      try {
        saved = await httpJson('POST', supabaseUrl + '/rest/v1/rpc/magia_record_turn_control_event', {
          apikey: anonKey, Authorization: 'Bearer ' + bearerToken(), 'Content-Type': 'application/json',
        }, { p_event: event });
      } catch (error) {
        if (httpErrorStatus(error) === 404) {
          throw new Error('TURN_CONTROL_RPC_UNAVAILABLE: O banco e o workflow precisam da implantação coordenada do controle de atendimento. A operação não foi confirmada.');
        }
        throw error;
      }
      if (!(Array.isArray(saved) ? saved[0] : saved)?.id) throw new Error('CONTROL_ORIGIN_NOT_PERSISTED');
      return saved;
    }
    return await httpJson('POST', supabaseUrl + '/rest/v1/channel_events', serviceHeaders('return=representation'), event);
  }

  // O envio e a mudança do agendamento já aconteceram: falha ao gravar o evento no histórico não pode virar erro
  // (o painel diria "não enviado" e ofereceria novo envio). Devolve null e o chamador sinaliza o aviso.
  async function recordSentEvent(event) {
    try { return await insertEvent(event); } catch (error) {
      if (String(error?.message || '').startsWith('TURN_CONTROL_RPC_UNAVAILABLE')) throw error;
      return null;
    }
  }
  const eventWarning = saved => (saved ? {} : { event_warning: 'EVENT_NOT_RECORDED' });

  // Resposta manual: a mensagem já saiu, e este evento também pausa a IA na conversa. Repete só a gravação, nunca o envio.
  // Repetir é seguro: a função de controle e o índice único de command_id não gravam duas vezes, e 409 numa repetição
  // quer dizer que a tentativa anterior gravou.
  async function recordManualReply(event, attempts = 3) {
    for (let attempt = 1; ; attempt++) {
      try { return { saved: await insertEvent(event) }; } catch (error) {
        if (attempt > 1 && httpErrorStatus(error) === 409) return { saved: { command_id: event.command_id } };
        if (attempt >= attempts) return { saved: null, ...eventWarning(null), ai_pause_recorded: false,
          warning: 'A mensagem foi enviada, mas não apareceu no histórico e a pausa da IA não foi registrada: a IA pode responder nesta conversa. Não envie de novo; assuma a conversa para pausar a IA.' };
        await new Promise(resolve => setTimeout(resolve, 250 * attempt));
      }
    }
  }

  async function loadTenantSettings(tenantId) {
    const { supabaseUrl } = supabaseConfig();
    const rows = await httpJson(
      'GET',
      supabaseUrl + '/rest/v1/tenant_settings?select=settings,timezone&tenant_id=eq.' + encodeURIComponent(tenantId) + '&limit=1',
      serviceHeaders(),
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    // O fuso do tenant fica na coluna timezone; sem ela, vale o que estiver em settings.
    const settings = row?.settings || {};
    const columnZone = String(row?.timezone || '').trim();
    return columnZone ? { ...settings, timezone: columnZone } : settings;
  }

  async function loadKanbanColumns(tenantId, boardId) {
    const { supabaseUrl } = supabaseConfig();
    const rows = await httpJson(
      'GET',
      supabaseUrl + '/rest/v1/kanban_columns?select=id,name,automation_key,position&tenant_id=eq.' + encodeURIComponent(tenantId)
        + '&board_id=eq.' + encodeURIComponent(boardId) + '&order=position.asc',
      serviceHeaders(),
    );
    return Array.isArray(rows) ? rows : [];
  }

  function validateKanbanOrder(existing, orderedAutomationKeys) {
    const expected = existing.map((column) => String(column.automation_key || '')).filter(Boolean);
    const suggested = Array.isArray(orderedAutomationKeys) ? orderedAutomationKeys.map((key) => String(key || '').trim()).filter(Boolean) : [];
    return expected.length > 0 && suggested.length === expected.length
      && new Set(suggested).size === suggested.length
      && expected.every((key) => suggested.includes(key));
  }

  // Custo do Gemini por tenant (ai_usage_by_model): só números. A falha é ignorada, porque é só medição.
  async function recordAiUsage(tenant, model, operation, response) {
    const usage = response?.usageMetadata;
    if (!(Number(usage?.promptTokenCount) > 0)) return;
    await httpJson('POST', supabaseConfig().supabaseUrl + '/rest/v1/rpc/magia_record_ai_usage', serviceHeaders(), {
      p_tenant: tenant.id, p_calls: [{ model, operation, input_tokens: Number(usage.promptTokenCount),
        cached_tokens: Number(usage.cachedContentTokenCount) || 0,
        output_tokens: (Number(usage.candidatesTokenCount) || 0) + (Number(usage.thoughtsTokenCount) || 0) }],
    }).catch(() => null);
  }

  // Modelo do tenant (settings.ai_model), o mesmo dos motores e dos follow-ups; sem ele, o padrão do servidor.
  function geminiModelFor(settings) {
    const model = String(settings.ai_model || env('GEMINI_MODEL', 'gemini-2.5-flash-lite')).trim();
    if (!/^gemini-[a-z0-9.-]+$/i.test(model)) throw new Error('Modelo Gemini invalido');
    return model;
  }
  // Modelos com raciocínio gastam parte de maxOutputTokens pensando (600 cortava a resposta) e podem devolver o raciocínio
  // marcado com thought, que nunca vai para a pessoa.
  function geminiText(response) {
    return (response?.candidates?.[0]?.content?.parts || []).filter(part => !part.thought).map(part => part.text || '').join('').trim();
  }
  const TONE_INSTRUCTION = 'Escreva em português brasileiro, como atendente da equipe, no tom do estabelecimento descrito em tom. O gênero de quem escreve e o tratamento da pessoa atendida seguem o tom; no que ele não disser, escreva de forma neutra, sem presumir gênero. ';

  async function suggestKanbanFlowOrder(tenant, payload) {
    const columns = await loadKanbanColumns(tenant.id, required(payload.boardId, 'payload.boardId'));
    if (!columns.length) throw new Error('Kanban sem colunas configuradas');
    const settings = await loadTenantSettings(tenant.id);
    const contextColumns = columns.map((column) => ({
      name: column.name,
      automation_key: column.automation_key,
      kind: ['verificar_sinal', 'agendamentos', 'conversas_abandonadas', 'follow_ups'].includes(column.automation_key) ? 'special_view' : 'stage',
    }));
    const prompt = `Organize somente a ordem visual das colunas do Kanban para o tenant. Nao crie, remova, renomeie nem altere automation_key. Etapas sao operacionais; special_view sao visoes derivadas e podem ficar depois do fluxo principal. Responda APENAS JSON valido: {"orderedAutomationKeys":[...],"reasoning":"..."}. Tenant: ${tenant.name || tenant.slug}. Segmento: ${tenant.industry || settings.business_context || settings.industry || ''}. Colunas: ${JSON.stringify(contextColumns)}`;
    const model = geminiModelFor(settings);
    const body = await httpJson('POST', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      'Content-Type': 'application/json',
      'x-goog-api-key': geminiKeyFor(tenant.slug),
    }, { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: 'application/json' } });
    await recordAiUsage(tenant, model, 'kanban_order', body);
    const text = geminiText(body);
    if (!text) throw new Error('Gemini sem proposta de fluxo');
    let proposal;
    try { proposal = JSON.parse(text); } catch (error) { throw new Error('Gemini retornou proposta invalida'); }
    if (!validateKanbanOrder(columns, proposal?.orderedAutomationKeys)) throw new Error('Gemini retornou colunas invalidas');
    return { proposal: { orderedAutomationKeys: proposal.orderedAutomationKeys, reasoning: String(proposal.reasoning || '').trim() } };
  }

  async function applyKanbanFlowOrder(tenant, payload) {
    const boardId = required(payload.boardId, 'payload.boardId');
    const columns = await loadKanbanColumns(tenant.id, boardId);
    if (!validateKanbanOrder(columns, payload.orderedAutomationKeys)) throw new Error('Ordem de colunas invalida');
    const { supabaseUrl } = supabaseConfig();
    await httpJson('POST', supabaseUrl + '/rest/v1/rpc/reorder_kanban_columns', serviceHeaders(), {
      p_tenant_id: tenant.id,
      p_board_id: boardId,
      p_positions: payload.orderedAutomationKeys.map((automation_key, position) => ({ automation_key, position })),
    });
    return { ok: true, board_id: boardId, orderedAutomationKeys: payload.orderedAutomationKeys };
  }

  function paymentSignalConfirmationMessage(settings = {}) {
    const payment = settings.payment && typeof settings.payment === 'object' ? settings.payment : {};
    const configured = String(settings.payment_signal_confirmation_message || payment.confirmation_message || '').trim();
    if (configured) return configured;
    return 'Reserva confirmada! Recebemos a confirmacao do sinal. A equipe vai seguir com a confirmacao final por aqui.';
  }

  const TEMPLATE_INVALID_MESSAGE = 'Modelo de mensagem invalido. Revise a configuracao do pedido.';
// >>> shared_appointment_template
// Módulo dos dois motores (noria_core.js e salon/salon_engine.js) e do roteador de comandos (n8n/code/command_router.js),
// projetado pelo build. Edite aqui e copie para as regiões; ver scripts/lib/shared_regions.cjs. Preenche o modelo de
// mensagem do tenant ({nome}, {servicos}, {data} e {hora}) com os dados do agendamento, no fuso do tenant.
function renderAppointmentRequest(template, appointment, timeZone, invalidMessage = 'APPOINTMENT_REQUEST_TEMPLATE_INVALID') {
  const zone = String(timeZone || 'America/Sao_Paulo');
  const start = new Date(appointment.starts_at);
  const values = {
    nome: appointment.contact_name || '',
    // Pedido de avaliação presencial: a mensagem deixa claro que é a avaliação, não o serviço.
    servicos: (appointment.metadata?.evaluation_visit === true ? 'Avaliação de ' : '') + (appointment.metadata?.services || []).join(' e '),
    data: new Intl.DateTimeFormat('pt-BR', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' }).format(start),
    hora: new Intl.DateTimeFormat('pt-BR', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(start),
  };
  const text = String(template || '').replace(/\{(nome|servicos|data|hora)\}/g, (_, key) => values[key]);
  if (/[{}]/.test(text) || !text.trim()) throw new Error(invalidMessage);
  return text.trim();
}
// <<< shared_appointment_template

  // Fuso do tenant: data e hora "de parede" -> instante (sem bibliotecas). NaN se inválido.
  function zonedWallToEpoch(date, time, timeZone) {
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '')), tm = /^(\d{2}):(\d{2})$/.exec(String(time || ''));
    if (!dm || !tm) return NaN;
    const wall = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]));
    let guess = wall;
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess))
          .filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
        guess = wall - (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - guess);
      }
    } catch (error) { return NaN; }
    return guess;
  }

  // Fuso do tenant, já trazido por loadTenantSettings.
  const timeZoneOf = settings => String(settings.timezone || 'America/Sao_Paulo');

  // Envio preso (o n8n caiu entre reservar e registrar): depois de 2 minutos a equipe pode conferir, como no incerto.
  function sendStuck(startedAt) {
    const age = Date.now() - Date.parse(startedAt || '');
    return Number.isFinite(age) && age >= 120000;
  }

// >>> shared_flyers
// Flyers do tenant (settings.flyers, 09/12/2026): imagens do Storage que a IA envia sob demanda, com a tag
// [ENVIAR_FLYER:<id>], ou que o painel envia em etapas do agendamento (payment.confirmation_flyer_id e
// appointment_request.deposit_request_flyer_id). Projetado pelo build no motor de salão e no roteador de comandos; edite
// aqui e copie para as regiões (ver scripts/lib/shared_regions.cjs). Não lê nada do motor nem do roteador: tudo vem por
// parâmetro.
const FLYER_STORAGE_BUCKET = 'product-catalog';
const FLYER_ID_PATTERN = /^[a-z0-9_]{2,64}$/;
const FLYER_TAG_PATTERN = /\[ENVIAR_FLYER\s*:\s*([a-z0-9_]{2,64})\s*\]/i;

function normalizeFlyerId(value) {
  return String(value || '').trim().toLowerCase();
}

// Limite de validade: null quando não há, false quando a data é inválida.
function flyerDateLimit(value) {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? false : date;
}

// Utilizável agora: ativo, id válido, imagem do próprio tenant no bucket público do catálogo e dentro da validade.
// Validade com data inválida tira o flyer: uma tabela de preços nova não pode sair antes da hora.
function flyerIsUsable(flyer, tenantSlug, now) {
  if (!flyer || typeof flyer !== 'object' || flyer.active !== true) return false;
  if (!FLYER_ID_PATTERN.test(normalizeFlyerId(flyer.id))) return false;
  if (flyer.storage_bucket !== FLYER_STORAGE_BUCKET) return false;
  const storagePath = String(flyer.storage_path || '').trim();
  if (!tenantSlug || !storagePath || storagePath.includes('..') || !storagePath.startsWith(tenantSlug + '/')) return false;
  if (flyer.mime_type && !/^image\//i.test(String(flyer.mime_type))) return false;
  const from = flyerDateLimit(flyer.valid_from), until = flyerDateLimit(flyer.valid_until);
  if (from === false || until === false) return false;
  return !(from && now < from) && !(until && now > until);
}

function activeTenantFlyers(settings, tenantSlug, now = new Date()) {
  const list = settings && Array.isArray(settings.flyers) ? settings.flyers : [];
  return list.filter(flyer => flyerIsUsable(flyer, tenantSlug, now))
    .map(flyer => ({ ...flyer, id: normalizeFlyerId(flyer.id), storage_path: String(flyer.storage_path).trim() }));
}

function findActiveFlyer(settings, tenantSlug, flyerId, now = new Date()) {
  const id = normalizeFlyerId(flyerId);
  if (!id) return null;
  return activeTenantFlyers(settings, tenantSlug, now).find(flyer => flyer.id === id) || null;
}

function extractFlyerTag(text) {
  const match = String(text || '').match(FLYER_TAG_PATTERN);
  return match ? match[1].toLowerCase() : null;
}

// URL pública e dados do envio. `media` segue o formato de mídia dos eventos do painel; quem envia acrescenta a origem.
function flyerDelivery(flyer, supabaseUrl) {
  const base = String(supabaseUrl || '').replace(/\/+$/, '');
  const url = base + '/storage/v1/object/public/' + flyer.storage_bucket + '/'
    + flyer.storage_path.split('/').map(encodeURIComponent).join('/');
  const mimeType = String(flyer.mime_type || 'image/jpeg').trim();
  const fileName = String(flyer.file_name || (flyer.id + '.jpg')).trim();
  const caption = String(flyer.caption || '').trim();
  return { url, mimeType, fileName, caption, media: { kind: 'image', category: 'image', status: 'stored', verified: true,
    bucket: flyer.storage_bucket, storagePath: flyer.storage_path, url, mimeType, fileName, caption } };
}
// <<< shared_flyers

// >>> shared_gemini_reservation
// Reserva de cota do Gemini fora dos motores (follow-ups, disparos, mensagens e comandos de agendamento): o mesmo contrato
// do CORE (magia_gemini_reserve), com o limite diário do tenant e, quando configurado, o controle compartilhado de
// RPM/TPM/RPD/concorrência. Projetado pelo build; edite aqui e copie para as regiões (ver scripts/lib/shared_regions.cjs).
// Não lê nada do nó: env (leitor de variável) e rpc (chamada ao banco) vêm por parâmetro.
function geminiReservationConfig(env) {
  const scope = env('GEMINI_RATE_SCOPE');
  const maxRpm = Number(env('GEMINI_MAX_RPM', '0')), maxTpm = Number(env('GEMINI_MAX_TPM', '0')), maxRpd = Number(env('GEMINI_MAX_RPD', '0'));
  const required = env('GEMINI_RATE_CONTROL_REQUIRED', 'false').toLowerCase() === 'true';
  const distributed = /^[a-zA-Z0-9._:-]{1,120}$/.test(scope) && [maxRpm, maxTpm, maxRpd].every(value => Number.isFinite(value) && value > 0);
  return { scope, maxRpm, maxTpm, maxRpd, required, distributed };
}
// Devolve { allowed, reason, lease }: recusa ou controle fora do ar nunca lançam, para cada fluxo decidir o que fazer.
async function reserveGeminiCall({ env, rpc, tenantId, dailyLimit, model, operation, payload }) {
  const refused = reason => ({ allowed: false, reason, lease: null });
  const config = geminiReservationConfig(env);
  if (config.required && !config.distributed) return refused('controller_not_configured');
  const configuredLimit = Number(dailyLimit ?? 500);
  const leaseId = operation + ':' + Date.now() + ':' + Math.random().toString(36).slice(2, 10);
  const leaseTtlMs = Math.max(20000, Math.min(Number(env('GEMINI_LEASE_TTL_MS', '30000')) || 30000, 120000));
  const cooldownMs = Math.max(1000, Math.min(Number(env('GEMINI_CIRCUIT_COOLDOWN_MS', '30000')) || 30000, 300000));
  let estimated = 1000;
  try {
    estimated = Math.max(1, Math.ceil(JSON.stringify(payload || {}).length / 3.5)
      + Math.min(Math.max(Number(payload?.generationConfig?.maxOutputTokens || 512), 1), 8192));
  } catch (_) { }
  let result;
  try {
    result = await rpc('magia_gemini_reserve', {
      p_tenant_id: tenantId, p_daily_limit: Number.isFinite(configuredLimit) ? Math.trunc(configuredLimit) : 500,
      p_model: model, p_lease_id: leaseId, p_estimated_tokens: estimated,
      ...(config.distributed ? {
        p_scope: config.scope, p_max_concurrent: Math.max(1, Math.min(Number(env('GEMINI_MAX_CONCURRENT_CALLS', '2')) || 2, 20)),
        p_max_rpm: config.maxRpm, p_max_tpm: config.maxTpm, p_max_rpd: config.maxRpd,
        p_lease_ttl_ms: leaseTtlMs, p_probe_cooldown_ms: cooldownMs,
      } : {}),
    });
  } catch (_) { return refused('controller_unavailable'); }
  if (!result || result.allowed !== true) return refused(String(result?.reason || 'unavailable').slice(0, 60));
  return { allowed: true, reason: '', lease: config.distributed ? { scope: config.scope, model, lease_id: leaseId } : null };
}
async function releaseGeminiCall(rpc, lease, outcome) {
  if (!lease) return;
  try {
    await rpc('magia_gemini_release', { p_scope: lease.scope, p_model: lease.model, p_lease_id: lease.lease_id, p_outcome: outcome, p_cooldown_ms: 30000 });
  } catch (_) { }
}
// Limite de uma resposta curta: o raciocínio conta em maxOutputTokens, e nos gemini-3.* ele não desliga; com pouco
// espaço, a resposta parava no meio (MAX_TOKENS).
function geminiShortReplyConfig(model) {
  return /^gemini-3\./.test(model) ? { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: 'low' } }
    : { maxOutputTokens: 512, thinkingConfig: { thinkingBudget: 0 } };
}
function httpErrorStatus(error) {
  const status = Number(error?.response?.status ?? error?.httpCode ?? error?.statusCode ?? error?.status);
  return Number.isInteger(status) && status > 0 ? status : null;
}
// Mesmas categorias dos motores para o circuito compartilhado.
function geminiReleaseOutcome(error) {
  const status = httpErrorStatus(error);
  if (status === 429) return 'rate_limit';
  if (status === null) return 'network_or_timeout';
  return status >= 500 ? 'upstream_server' : 'released';
}
// <<< shared_gemini_reservation

  // Flyers de uma etapa do agendamento (sinal pedido ou confirmado), enviados depois do texto. A configuração aceita um id
  // ou uma lista, e a lista sai na ordem em que está. A etapa já foi gravada: uma falha aqui não desfaz nada, não segura os
  // flyers seguintes e volta em flyer_delivery. O evento nunca leva handoff: quem muda o controle da conversa é o evento da
  // etapa, que tem origem comprovada; um flyer com handoff viraria o último controle, sem origem, e travaria o turno seguinte.
  async function sendConfiguredFlyers({ settings, flyerIds, row, commandId, stage }) {
    const results = [];
    for (const flyerId of [].concat(flyerIds || [])) {
      const flyer = findActiveFlyer(settings, tenantSlug, flyerId);
      if (!flyer) {
        results.push({ sent: false, skipped: 'inactive_or_unknown_flyer', flyer_id: normalizeFlyerId(flyerId) });
        continue;
      }
      const delivery = flyerDelivery(flyer, supabaseConfig().supabaseUrl);
      try {
        const sent = await sendWhatsAppMedia(evolution, externalConversationId,
          { category: 'image', mimeType: delivery.mimeType, fileName: delivery.fileName }, delivery.url, delivery.caption);
        if (!sent.messageId) throw new Error('Evolution nao retornou identificador do flyer');
        // command_id próprio: o da etapa já está no evento do texto, e o banco só aceita um evento por comando.
        const saved = await recordSentEvent({ tenant_id: tenant.id, tenant_slug: tenantSlug, channel_type: normalizedChannel,
          external_conversation_id: externalConversationId, external_message_id: sent.messageId, direction: 'outbound', sender_type: 'system',
          contact_name: row.contact_name || 'Contato', message_text: delivery.caption, service: 'operator_flyer', stage, handoff: false,
          response_text: null, ai_provider: 'operator_flyer', sent_by_user: user.email || user.id, delivery_status: 'sent',
          command_id: commandId + ':flyer:' + flyer.id,
          raw_payload: { flyer_id: flyer.id, appointment_id: row.id, media: { ...delivery.media, origin: 'operator' } } });
        results.push({ sent: true, id: sent.messageId, flyer_id: flyer.id, ...eventWarning(saved) });
      } catch (error) {
        results.push({ sent: false, flyer_id: flyer.id, error: String(error?.message || error).slice(0, 180) });
      }
    }
    return results.length ? { flyer_delivery: results } : {};
  }

  // Parsing técnico dos campos estruturados devolvidos pelo Gemini (não analisa prosa).
  function normalizeTimeField(value) {
    const match = /^(\d{1,2})(?:[:h](\d{2})?)?h?$/.exec(String(value || '').toLowerCase().replace(/\s+/g, ''));
    if (!match) return '';
    const hour = Number(match[1]), minute = match[2] === undefined ? 0 : Number(match[2]);
    return hour > 23 || minute > 59 ? '' : String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  }
  function sameDateField(value, expectedIso) {
    const text = String(value || '').trim();
    const br = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(text), iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    let day, month, year = null;
    if (br) { day = Number(br[1]); month = Number(br[2]); year = br[3] ? Number(br[3].length === 2 ? '20' + br[3] : br[3]) : null; }
    else if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]); }
    else return false;
    return day === Number(expectedIso.slice(8, 10)) && month === Number(expectedIso.slice(5, 7)) && (year === null || year === Number(expectedIso.slice(0, 4)));
  }
  function plainKey(value) { return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase(); }

  // Parsing técnico do texto final: procura a data (dd/mm, "dia 29", "29 de setembro", aaaa-mm-dd) e a hora (14:00, 14h, 14h30, 14 horas).
  function textMentionsSchedule(text, isoDate, hhmm) {
    const plain = plainKey(text);
    const day = Number(isoDate.slice(8, 10)), month = Number(isoDate.slice(5, 7));
    const months = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    const d = '0?' + day, m = '0?' + month;
    const dateOk = new RegExp('(?<!\\d)' + d + '\\s*/\\s*' + m + '(?!\\d)').test(plain)
      || new RegExp('(?<!\\d)' + d + '\\s+de\\s+' + months[month - 1] + '(?![a-z])').test(plain)
      || new RegExp('\\bdia\\s+' + d + '(?!\\d)').test(plain)
      || plain.includes(isoDate);
    const hour = Number(hhmm.slice(0, 2)), minute = Number(hhmm.slice(3, 5));
    const h = '0?' + hour;
    const timeOk = minute === 0
      ? new RegExp('(?<!\\d)' + h + '\\s*(?::00|h00|h|\\s+horas?)(?!\\d)').test(plain)
      : new RegExp('(?<!\\d)' + h + '\\s*(?::|h)\\s*' + String(minute).padStart(2, '0') + '(?!\\d)').test(plain);
    return dateOk && timeOk;
  }
  // O Gemini redige; o código só confere os dados estruturados que ele declara ter usado.
  // expected: { date: 'AAAA-MM-DD', time: 'HH:MM', services?: [], template?: string }. Devolve o texto ou lança.
  async function composeWithGemini(settings, tenant, row, purpose, expected, extraFacts = {}) {
    const model = geminiModelFor(settings);
    const key = required(geminiKeyFor(tenant.slug), 'GEMINI_API_KEY');
    // Data por extenso para o texto à cliente ("terça-feira, 29 de setembro"); o campo estruturado conferido segue DD/MM/AAAA.
    const [isoYear, isoMonth, isoDay] = expected.date.split('-').map(Number);
    const displayDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
      .format(new Date(Date.UTC(isoYear, isoMonth - 1, isoDay, 12)));
    const facts = { empresa: tenant.name || tenant.slug, tom: String(settings.tone || '').slice(0, 400), cliente: row.contact_name || '',
      servicos: expected.services || row.metadata?.services || [], data: displayDate, hora: expected.time, ...extraFacts,
      ...(expected.template ? { modelo_do_estabelecimento: expected.template } : {}) };
    const prompt = purpose + ' ' + TONE_INSTRUCTION + 'Use somente os dados fornecidos, sem inventar fatos, disponibilidade ou promessas. '
      + (expected.template ? 'O modelo_do_estabelecimento traz informações e avisos obrigatórios do estabelecimento: reescreva com naturalidade, mas preserve todas elas (sem copiar a forma); marque avisos_do_modelo_mantidos como verdadeiro somente se nenhuma foi omitida. ' : '')
      + 'Informe também, nos campos estruturados, a data no formato DD/MM (sem ano), a hora no formato HH:MM e os serviços exatamente como aparecem na mensagem. Não inclua instruções internas nem aspas. Dados: ' + JSON.stringify(facts);
    const schema = { type: 'OBJECT', properties: { text: { type: 'STRING' }, date: { type: 'STRING' }, time: { type: 'STRING' },
      services: { type: 'ARRAY', items: { type: 'STRING' } }, avisos_do_modelo_mantidos: { type: 'BOOLEAN' } }, required: ['text', 'date', 'time'] };
    const request = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 4096, responseMimeType: 'application/json', responseSchema: schema } };
    // A cota só pode recusar quando há o modelo do estabelecimento para enviar no lugar; sem ele, o aviso não pode deixar de sair.
    const rpc = (name, body) => httpJson('POST', supabaseConfig().supabaseUrl + '/rest/v1/rpc/' + name, serviceHeaders(), body);
    const quota = expected.template ? await reserveGeminiCall({ env, rpc, tenantId: tenant.id, dailyLimit: settings.gemini_daily_limit, model,
      operation: 'appointment_command:' + row.id, payload: request }) : { allowed: true, lease: null };
    if (!quota.allowed) throw new Error('GEMINI_QUOTA_DEFERRED:' + quota.reason);
    let generated;
    try {
      generated = await httpJson('POST', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { 'Content-Type': 'application/json', 'x-goog-api-key': key }, request);
    } catch (error) {
      await releaseGeminiCall(rpc, quota.lease, geminiReleaseOutcome(error));
      throw error;
    }
    await releaseGeminiCall(rpc, quota.lease, 'success');
    await recordAiUsage(tenant, model, 'appointment_message', generated);
    let value;
    try { value = JSON.parse(geminiText(generated)); } catch (error) { throw new Error('Gemini nao devolveu mensagem estruturada'); }
    const text = String(value?.text || '').trim();
    if (!text) throw new Error('Gemini nao gerou mensagem');
    if (!sameDateField(value.date, expected.date) || normalizeTimeField(value.time) !== expected.time) throw new Error('Gemini nao gerou mensagem com data e horario exatos');
    // Os campos estruturados estão corretos, mas o texto enviado ao cliente também precisa trazer a data e a hora.
    if (!textMentionsSchedule(text, expected.date, expected.time)) throw new Error('Gemini nao citou data e horario no texto da mensagem');
    if (Array.isArray(expected.services) && expected.services.length) {
      const used = new Set((Array.isArray(value.services) ? value.services : []).map(plainKey));
      if (!expected.services.every(service => used.has(plainKey(service)))) throw new Error('Gemini nao citou os servicos do pedido');
    }
    if (expected.template && value.avisos_do_modelo_mantidos !== true) throw new Error('Gemini omitiu avisos obrigatorios do modelo');
    return { text, model };
  }

  async function confirmAppointment(tenantId, appointmentId) {
    const { supabaseUrl } = supabaseConfig();
    const rows = await httpJson(
      'GET',
      supabaseUrl + '/rest/v1/appointments?select=id,metadata,status&tenant_id=eq.' + encodeURIComponent(tenantId) + '&id=eq.' + encodeURIComponent(appointmentId) + '&limit=1',
      serviceHeaders(),
    );
    const appointment = Array.isArray(rows) ? rows[0] : null;
    if (!appointment) throw new Error('Agendamento nao encontrado: ' + appointmentId);
    const metadata = {
      ...(appointment.metadata || {}),
      payment_status: 'confirmed_by_operator',
      payment_confirmed_at: new Date().toISOString(),
    };
    const updated = await httpJson(
      'PATCH',
      supabaseUrl + '/rest/v1/appointments?tenant_id=eq.' + encodeURIComponent(tenantId) + '&id=eq.' + encodeURIComponent(appointmentId),
      serviceHeaders('return=representation'),
      {
        status: 'confirmed',
        metadata,
        updated_at: new Date().toISOString(),
      },
    );
    return Array.isArray(updated) ? updated[0] : updated;
  }

  async function sendTelegram(token, chatId, text) {
    const body = await httpJson('POST', 'https://api.telegram.org/bot' + token + '/sendMessage', {
      'Content-Type': 'application/json',
    }, { chat_id: chatId, text, disable_web_page_preview: true });
    if (!body || body.ok === false) throw new Error(body?.description || 'Falha ao enviar mensagem no Telegram');
    return { provider: 'telegram', raw: body, messageId: body?.result?.message_id ? String(body.result.message_id) : '' };
  }

  async function sendInstagram(token, recipientId, text) {
    const body = await httpJson('POST', 'https://graph.facebook.com/v18.0/me/messages', {
      'Content-Type': 'application/json',
    }, { recipient: { id: recipientId }, message: { text } });
    if (!body || body.error) throw new Error(body?.error?.message || 'Falha ao enviar DM no Instagram');
    return { provider: 'instagram', raw: body, messageId: body?.message_id || '' };
  }

  async function sendWhatsApp(config, recipientId, text) {
    if (!config.baseUrl || !config.apiKey || !config.instance) {
      throw new Error('Credenciais Evolution especificas do tenant nao configuradas');
    }
    const body = await httpJson(
      'POST',
      config.baseUrl + '/message/sendText/' + encodeURIComponent(config.instance),
      { 'Content-Type': 'application/json', apikey: config.apiKey },
      { number: String(recipientId).replace(/@s\.whatsapp\.net$/, ''), text },
    );
    if (!body || body.error) throw new Error(body?.message || body?.error || 'Falha ao enviar mensagem no WhatsApp');
    return { provider: 'evolution_api', raw: body, messageId: body?.key?.id || body?.message?.key?.id || body?.id || '' };
  }

  // Anexo do painel (manual_reply no WhatsApp): o arquivo já está no Storage; aqui só validamos o contrato, assinamos uma URL
  // curta com a service role e enviamos pela Evolution. A URL assinada nunca é gravada no evento.
  const ATTACHMENT_CATEGORIES = ['image', 'video', 'audio', 'document'];
  const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
  const SIGNED_URL_REMOVED = '[url-assinada-removida]';

  function validateAttachment(raw, tenantSlug) {
    const a = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!a) throw new Error('Anexo invalido');
    const storagePath = String(a.storage_path || '');
    if (a.bucket !== 'channel-media') throw new Error('Anexo invalido: bucket nao permitido');
    const prefix = tenantSlug + '/outbound/';
    const fileKey = storagePath.slice(prefix.length);
    if (storagePath.includes('..') || !storagePath.startsWith(prefix) || !/^[A-Za-z0-9._-]+$/.test(fileKey)) {
      throw new Error('Anexo invalido: caminho nao pertence a esta empresa');
    }
    if (!Number.isInteger(a.size) || a.size < 1 || a.size > ATTACHMENT_MAX_BYTES) throw new Error('Anexo invalido: tamanho maximo de 10 MB');
    if (!ATTACHMENT_CATEGORIES.includes(a.category)) throw new Error('Anexo invalido: tipo de arquivo nao suportado');
    const mimeType = String(a.mime_type || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*(\s*;\s*[A-Za-z0-9_.-]+=("[^"]*"|[^\s;"]+))*$/.test(mimeType)) {
      throw new Error('Anexo invalido: tipo MIME invalido');
    }
    const fileName = String(a.file_name || fileKey).replace(/[\r\n\\/]/g, '_').slice(0, 200);
    return { bucket: a.bucket, storagePath, fileName, mimeType, size: a.size, category: a.category };
  }

  async function signAttachmentUrl(attachment) {
    const { supabaseUrl } = supabaseConfig();
    let signed = null;
    try {
      signed = await httpJson('POST',
        supabaseUrl + '/storage/v1/object/sign/' + attachment.bucket + '/' + attachment.storagePath.split('/').map(encodeURIComponent).join('/'),
        serviceHeaders(), { expiresIn: 900 });
    } catch (error) { signed = null; }
    const relative = String(signed?.signedURL || signed?.signedUrl || '');
    if (!relative) throw new Error('Anexo não encontrado');
    return /^https?:\/\//i.test(relative) ? relative : supabaseUrl + '/storage/v1' + (relative.startsWith('/') ? '' : '/') + relative;
  }

  async function sendWhatsAppMedia(config, recipientId, attachment, mediaUrl, caption) {
    if (!config.baseUrl || !config.apiKey || !config.instance) {
      throw new Error('Credenciais Evolution especificas do tenant nao configuradas');
    }
    const number = String(recipientId).replace(/@s\.whatsapp\.net$/, '');
    const isAudio = attachment.category === 'audio';
    const body = await httpJson(
      'POST',
      config.baseUrl + (isAudio ? '/message/sendWhatsAppAudio/' : '/message/sendMedia/') + encodeURIComponent(config.instance),
      { 'Content-Type': 'application/json', apikey: config.apiKey },
      isAudio
        ? { number, audio: mediaUrl }
        : { number, mediatype: attachment.category, mimetype: attachment.mimeType, caption, media: mediaUrl, fileName: attachment.fileName },
    );
    if (!body || body.error) throw new Error(body?.message || body?.error || 'Falha ao enviar anexo no WhatsApp');
    // A Evolution pode devolver a URL enviada; ela é temporária e assinada, então não vai para o evento.
    const raw = JSON.parse(JSON.stringify(body).split(mediaUrl).join(SIGNED_URL_REMOVED).replace(/https?:\/\/[^"\s\\]*\/object\/sign\/[^"\s\\]*/g, SIGNED_URL_REMOVED));
    return { provider: 'evolution_api', raw, messageId: body?.key?.id || body?.message?.key?.id || body?.id || '' };
  }

  // Aba Integrações do painel: status e QR Code da instância Evolution da própria empresa (variáveis do tenant).
  // Só dono/administrador (quem escaneia controla o WhatsApp da empresa); a chave da Evolution nunca volta ao painel.
  const WHATSAPP_CONNECTION_COMMANDS = ['whatsapp_connection_status', 'whatsapp_connect_qr', 'whatsapp_disconnect'];

  function whatsappConnectionState(value) {
    const state = String(value || '').toLowerCase();
    return state === 'open' ? 'connected' : state === 'connecting' ? 'connecting' : 'disconnected';
  }

  async function whatsappConnection(command, tenantSlug, payload) {
    const config = evolutionFor(tenantSlug);
    if (!config.baseUrl || !config.apiKey || !config.instance) {
      throw new Error('O WhatsApp desta empresa ainda não está configurado. Fale com o suporte da Noria.');
    }
    let phone = '';
    if (command === 'whatsapp_connect_qr' && payload.phone !== undefined && payload.phone !== null && String(payload.phone).trim() !== '') {
      phone = String(payload.phone).replace(/\D/g, '');
      if (phone.length === 10 || phone.length === 11) phone = '55' + phone;
      if (phone.length < 12 || phone.length > 15) throw new Error('Informe o número do WhatsApp com DDD (ex.: 22 99999-0000).');
    }
    const base = config.baseUrl;
    const evolution = async (pathName, method = 'GET') => {
      try { return await httpJson(method, base + pathName, { apikey: config.apiKey }); }
      catch (error) { throw new Error('Não foi possível falar com o WhatsApp agora. Tente de novo em instantes.'); }
    };
    const instance = encodeURIComponent(config.instance);
    // Número e nome do perfil conectados. A resposta da Evolution traz também o token da instância: só estes dois
    // campos saem daqui. Falha nesta consulta não derruba o status.
    const connectedResult = async () => {
      const out = { ok: true, command, tenant_slug: tenantSlug, state: 'connected' };
      try {
        const rows = await httpJson('GET', base + '/instance/fetchInstances?instanceName=' + instance, { apikey: config.apiKey });
        const found = (Array.isArray(rows) ? rows : [rows]).map(row => row?.instance || row).find(row => row?.name === config.instance || row?.instanceName === config.instance);
        const phone = String(found?.ownerJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        if (phone.length >= 10 && phone.length <= 15) out.phone = phone;
        if (typeof found?.profileName === 'string' && found.profileName.trim()) out.profile_name = found.profileName.trim().slice(0, 80);
      } catch (error) { /* status continua válido sem o número */ }
      return out;
    };
    const status = await evolution('/instance/connectionState/' + instance);
    const state = whatsappConnectionState(status?.instance?.state || status?.state);
    // Desconectar = logout da sessão do WhatsApp; a instância continua e reconecta pelo QR Code.
    if (command === 'whatsapp_disconnect') {
      if (state !== 'disconnected') await evolution('/instance/logout/' + instance, 'DELETE');
      return { ok: true, command, tenant_slug: tenantSlug, state: 'disconnected' };
    }
    if (state === 'connected') return await connectedResult();
    if (command === 'whatsapp_connection_status') return { ok: true, command, tenant_slug: tenantSlug, state };
    const connect = await evolution('/instance/connect/' + instance + (phone ? '?number=' + encodeURIComponent(phone) : ''));
    if (whatsappConnectionState(connect?.instance?.state) === 'connected') return await connectedResult();
    let image = String(connect?.base64 || '');
    if (/^[A-Za-z0-9+/=]{100,}$/.test(image)) image = 'data:image/png;base64,' + image;
    if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image)) throw new Error('O WhatsApp não devolveu o QR Code. Tente de novo em instantes.');
    return { ok: true, command, tenant_slug: tenantSlug, state, qr_image: image, pairing_code: phone ? (connect?.pairingCode || null) : null };
  }

  const command = required(input.command, 'command');
  const tenantSlug = required(input.tenant_slug, 'tenant_slug').toLowerCase();
  const payload = input.payload || {};
  if (!['manual_reply', 'close_conversation', 'assign_conversation', 'confirm_payment_signal', 'confirm_appointment_request', 'reject_appointment_slot', 'notify_appointment_cancellation', 'invite_appointment_reschedule', 'suggest_kanban_flow_order', 'apply_kanban_flow_order', ...WHATSAPP_CONNECTION_COMMANDS].includes(command)) throw new Error('command nao suportado: ' + command);

  const user = await validateUserSession();
  const tenant = await loadTenant(tenantSlug);
  const membership = await assertTenantMember(user.id, tenant.id, ['suggest_kanban_flow_order', 'apply_kanban_flow_order'].includes(command) ? ['owner', 'admin', 'manager'] : undefined);

  if (WHATSAPP_CONNECTION_COMMANDS.includes(command)) {
    if (!['owner', 'admin'].includes(String(membership?.role))) throw new Error('Só o dono ou um administrador da empresa pode conectar o WhatsApp.');
    return await whatsappConnection(command, tenantSlug, payload);
  }

  if (command === 'suggest_kanban_flow_order') return await suggestKanbanFlowOrder(tenant, payload);
  if (command === 'apply_kanban_flow_order') return await applyKanbanFlowOrder(tenant, payload);

  const channelType = required(payload.channel_type, 'payload.channel_type').toLowerCase();
  const externalConversationId = required(payload.external_conversation_id, 'payload.external_conversation_id');
  const hasAttachment = payload.attachment !== undefined && payload.attachment !== null;
  if (hasAttachment && (command !== 'manual_reply' || channelType !== 'whatsapp')) throw new Error('Envio de anexo disponível apenas no WhatsApp');
  const attachment = hasAttachment ? validateAttachment(payload.attachment, tenantSlug) : null;
  const messageText = command === 'close_conversation'
    ? String(payload.message_text || 'Atendimento encerrado').trim()
    : command === 'assign_conversation'
      ? String(payload.message_text || 'Conversa atribuida').trim()
      : ['confirm_payment_signal', 'confirm_appointment_request', 'reject_appointment_slot', 'notify_appointment_cancellation', 'invite_appointment_reschedule'].includes(command)
        ? String(payload.message_text || '').trim()
    : attachment ? String(payload.message_text || '').trim() : required(payload.message_text, 'payload.message_text');
  const token = tokenFor(tenantSlug, channelType);
  const evolution = channelType === 'whatsapp' ? evolutionFor(tenantSlug) : null;
  const commandId = payload.command_id || tenantSlug + ':' + channelType + ':' + externalConversationId + ':' + Date.now();

  if (!['telegram', 'instagram', 'instagram_direct', 'whatsapp'].includes(channelType)) {
    throw new Error('channel_type ainda nao suportado para envio manual: ' + channelType);
  }
  if (!['close_conversation', 'assign_conversation'].includes(command) && channelType !== 'whatsapp' && !token) {
    throw new Error('token nao configurado para tenant=' + tenantSlug + ' channel=' + channelType);
  }

  const normalizedChannel = channelType === 'instagram_direct' ? 'instagram' : channelType;
  if (command === 'close_conversation') {
    const event = {
      tenant_id: tenant.id,
      tenant_slug: tenantSlug,
      channel_type: normalizedChannel,
      external_conversation_id: externalConversationId,
      external_message_id: commandId,
      direction: 'outbound',
      sender_type: 'system',
      contact_name: payload.contact_name || 'Contato',
      message_text: messageText,
      service: 'conversation_closed',
      stage: 'Finalizado',
      handoff: false,
      response_text: null,
      ai_provider: 'conversation_closed',
      ai_model: null,
      ai_error: '',
      ai_usage: {},
      sent_by_user: payload.sent_by_user || user.email || 'Operador Mag.IA',
      delivery_status: 'closed',
      command_id: commandId,
      raw_payload: {
        command,
        closed_by: payload.sent_by_user || user.email || 'Operador Mag.IA',
        reason: payload.reason || 'Atendimento encerrado pela interface',
      },
    };
    const saved = await insertEvent(event);
    return { ok: true, command, tenant_slug: tenantSlug, channel_type: normalizedChannel, command_id: commandId, external_message_id: event.external_message_id, saved };
  }

  if (command === 'notify_appointment_cancellation') {
    const appointmentId = required(payload.appointment_id, 'payload.appointment_id');
    const reason = required(payload.cancellation_reason, 'payload.cancellation_reason');
    if (normalizedChannel !== 'whatsapp') throw new Error('Canal incorreto para este agendamento');
    const { supabaseUrl } = supabaseConfig();
    const path = supabaseUrl + '/rest/v1/appointments?tenant_id=eq.' + encodeURIComponent(tenant.id)
      + '&id=eq.' + encodeURIComponent(appointmentId) + '&status=eq.cancelled';
    const rows = await httpJson('GET', path + '&select=*', serviceHeaders());
    const row = rows?.[0];
    if (!row || row.channel_type !== normalizedChannel || row.external_conversation_id !== externalConversationId || row.status !== 'cancelled')
      throw new Error('Agendamento cancelado nao pertence a esta conversa/canal');
    const metadata = row.metadata || {};
    if (String(metadata.cancel_reason || '').trim() !== reason) throw new Error('Motivo nao corresponde ao cancelamento registrado');
    if (payload.notice_resolution !== undefined) {
      // Conferência humana do aviso com entrega incerta (ou preso em envio há mais de 2 minutos). Nunca reenvia.
      const resolution = String(payload.notice_resolution || '');
      if (!['delivered', 'not_delivered'].includes(resolution)) throw new Error('Resolucao do aviso invalida');
      const stuck = metadata.cancellation_notice_state === 'sending' && sendStuck(metadata.cancellation_notice_at);
      if (metadata.cancellation_notice_state !== 'uncertain' && !stuck) throw new Error('Este aviso nao tem entrega incerta para verificar');
      if (!row.updated_at) throw new Error('Agendamento sem versao para controle de envio');
      const now = new Date().toISOString();
      const { cancellation_notice_state: _state, cancellation_notice_command: _command, cancellation_notice_echo_text: _echo, cancellation_notice_at: _at, ...cleared } = metadata;
      let next = cleared;
      if (resolution === 'delivered') {
        const knownId = String(payload.notice_message_id || metadata.cancellation_notice_message_id || '').trim();
        next = { ...cleared, cancellation_notice_state: 'sent', cancellation_notice_message_id: knownId || 'manual:' + (metadata.cancellation_notice_command || commandId),
          cancellation_notice_reconciled: { resolution, actor: user.id, at: now, message_id_unknown: !knownId } };
      } else {
        const { cancellation_notice_message_id: _id, ...withoutId } = cleared;
        next = { ...withoutId, cancellation_notice_reconciled: { resolution, actor: user.id, at: now } };
      }
      const settled = await httpJson('PATCH', path + '&updated_at=eq.' + encodeURIComponent(row.updated_at), serviceHeaders('return=representation'),
        { metadata: next, updated_at: now });
      if (settled?.length !== 1) throw new Error('Agendamento alterado por outro operador. Atualize a tela.');
      return { ok: true, command, resolved: true, resolution, appointment: settled[0] };
    }
    if (metadata.cancellation_notice_state === 'sent') return { ok: true, command, already_sent: true };
    if (metadata.cancellation_notice_state) throw new Error('Envio em andamento ou entrega incerta. Verifique no WhatsApp antes de tentar novamente.');
    if (!row.updated_at) throw new Error('Agendamento sem versao para controle de envio');
    const settings = await loadTenantSettings(tenant.id);
    const model = geminiModelFor(settings);
    const key = required(geminiKeyFor(tenant.slug), 'GEMINI_API_KEY');
    const context = { empresa: tenant.name || tenant.slug, segmento: tenant.industry || settings.industry || '',
      tom: String(settings.tone || '').slice(0, 400),
      cliente: row.contact_name || '', servico: row.title || row.metadata?.services || '', horario: row.starts_at || '', motivo: reason };
    // Sem reserva de cota: não há texto alternativo, e este aviso não pode deixar de sair.
    const prompt = 'Informe à pessoa atendida o cancelamento do agendamento em uma mensagem curta e acolhedora. ' + TONE_INSTRUCTION + 'Use somente os dados fornecidos, sem inventar fatos ou promessas. Não inclua instruções internas, aspas ou explicações. Dados: ' + JSON.stringify(context);
    const generated = await httpJson('POST', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 4096 } });
    await recordAiUsage(tenant, model, 'cancellation_notice', generated);
    const text = geminiText(generated);
    if (!text) throw new Error('Gemini nao gerou mensagem de cancelamento');
    const claim = { ...metadata, cancellation_notice_state: 'sending', cancellation_notice_command: commandId, cancellation_notice_echo_text: text,
      cancellation_notice_at: new Date().toISOString() };
    const claimed = await httpJson('PATCH', path + '&updated_at=eq.' + encodeURIComponent(row.updated_at), serviceHeaders('return=representation'),
      { metadata: claim, updated_at: new Date().toISOString() });
    if (claimed?.length !== 1) throw new Error('Agendamento alterado por outro operador. Atualize a tela.');
    const claimPath = path + '&metadata->>cancellation_notice_state=eq.sending&metadata->>cancellation_notice_command=eq.' + encodeURIComponent(commandId);
    let sent;
    try {
      sent = await sendWhatsApp(evolution, externalConversationId, text);
      if (!sent.messageId) throw new Error('Evolution nao retornou identificador da mensagem');
    } catch (error) {
      let marked = true;
      try { await httpJson('PATCH', claimPath, serviceHeaders(), { metadata: { ...claim, cancellation_notice_state: 'uncertain' }, updated_at: new Date().toISOString() }); }
      catch (markError) { marked = false; }
      throw new Error('Entrega nao comprovada. Verifique no WhatsApp antes de tentar novamente.'
        + (marked ? '' : ' Nao foi possivel registrar a entrega incerta: o aviso continua em envio e pode ser conferido apos alguns minutos.'));
    }
    const { cancellation_notice_echo_text: _echoText, ...settledClaim } = claim;
    let updated;
    try {
      updated = await httpJson('PATCH', claimPath, serviceHeaders('return=representation'),
        { metadata: { ...settledClaim, cancellation_notice_state: 'sent', cancellation_notice_message_id: sent.messageId }, updated_at: new Date().toISOString() });
      if (updated?.length !== 1) throw new Error('registro alterado');
    } catch (error) {
      // O envio funcionou: guarda o id para a conferência não depender de digitação e deixa o aviso conferível.
      try { await httpJson('PATCH', claimPath, serviceHeaders(), { metadata: { ...claim, cancellation_notice_state: 'uncertain', cancellation_notice_message_id: sent.messageId }, updated_at: new Date().toISOString() }); } catch (markError) {}
      throw new Error('Mensagem enviada, mas o registro nao foi atualizado. Entrega incerta: confira no WhatsApp e registre o resultado.');
    }
    const saved = await recordSentEvent({ tenant_id: tenant.id, tenant_slug: tenantSlug, channel_type: normalizedChannel,
      external_conversation_id: externalConversationId, external_message_id: sent.messageId, direction: 'outbound', sender_type: 'system',
      contact_name: row.contact_name || 'Contato', message_text: text, service: 'appointment_cancellation_notice',
      stage: 'Agendamento cancelado', handoff: false, response_text: null, ai_provider: 'gemini', ai_model: model,
      sent_by_user: null, delivery_status: 'sent', command_id: commandId, raw_payload: { command, appointment_id: appointmentId, requested_by: user.id } });
    return { ok: true, command, appointment: updated[0], saved, ...eventWarning(saved) };
  }

  if (command === 'confirm_appointment_request' || command === 'reject_appointment_slot') {
    const appointmentId = required(payload.appointment_id, 'payload.appointment_id');
    const isConfirm = command === 'confirm_appointment_request';
    const settings = await loadTenantSettings(tenant.id);
    const config = settings.appointment_request;
    if (config?.mode !== 'operator_confirmation') throw new Error('Confirmacao de agendamento nao esta ativa nesta empresa');
    if (normalizedChannel !== 'whatsapp') throw new Error('Canal incorreto para este agendamento');
    const { supabaseUrl } = supabaseConfig();
    const appointmentPath = supabaseUrl + '/rest/v1/appointments?tenant_id=eq.' + encodeURIComponent(tenant.id)
      + '&id=eq.' + encodeURIComponent(appointmentId);
    const openPath = appointmentPath + '&status=eq.pending_confirmation';
    const rows = await httpJson('GET', appointmentPath + '&select=*', serviceHeaders());
    const row = rows[0];
    if (!row || row.channel_type !== normalizedChannel || row.external_conversation_id !== externalConversationId) {
      throw new Error('Agendamento nao pertence a esta conversa/canal');
    }
    // Sinal em 3 etapas (appointment_request.deposit_after_availability): confirmar a vaga envia o pedido de sinal
    // (deposit_request_template, literal) e deixa o agendamento em pending_payment; o confirm_payment_signal confirma.
    const depositAfterAvailability = isConfirm && config.deposit_after_availability === true;
    if (isConfirm && (row.status === 'confirmed' || (depositAfterAvailability && ['pending_payment', 'payment_reported'].includes(row.status)))) {
      return { ok: true, command, already_confirmed: true, appointment: row };
    }
    if (row.status !== 'pending_confirmation') throw new Error('Este pedido nao esta mais aguardando confirmacao');
    if (depositAfterAvailability && !String(config.deposit_request_template || '').trim()) {
      throw new Error('Modelo do pedido de sinal nao configurado. Revise a configuracao do pedido.');
    }
    const metadata = row.metadata || {};
    if (!isConfirm && payload.proposal_resolution !== undefined) {
      const resolution = String(payload.proposal_resolution || '');
      if (!['delivered', 'not_delivered'].includes(resolution)) throw new Error('Resolucao da proposta invalida');
      const proposal = metadata.slot_proposal;
      // Incerta, ou presa em envio há mais de 2 minutos (n8n caiu entre preparar e ativar). O banco confere de novo.
      const stuck = proposal?.status === 'sending' && metadata.confirmation_state === 'sending' && sendStuck(proposal.prepared_at);
      if (!proposal?.id || !((metadata.confirmation_state === 'uncertain' && proposal.status === 'uncertain') || stuck))
        throw new Error('Esta proposta nao tem entrega incerta para verificar');
      // O id é opcional: sem ele o banco usa o id gravado no envio ou registra a conferência manual sem id.
      const informedId = String(payload.proposal_message_id || '').trim();
      const messageId = resolution === 'delivered' && informedId ? informedId : null;
      const result = await httpJson('POST', supabaseUrl + '/rest/v1/rpc/magia_slot_proposal_reconcile', serviceHeaders(), {
        p_tenant: tenant.id, p_channel: normalizedChannel, p_chat: externalConversationId, p_appointment: appointmentId,
        p_proposal_id: proposal.id, p_resolution: resolution, p_actor: user.id, p_message_id: messageId,
      });
      if (!result?.appointment || !result?.proposal) throw new Error('Resolucao da proposta nao comprovada. Atualize o quadro.');
      return { ok: true, command, resolved: true, appointment: result.appointment, proposal: result.proposal };
    }
    if (!isConfirm && (payload.suggested_date !== undefined || payload.suggested_time !== undefined)) {
      // A proposta só é útil se a resposta puder ser lida: as duas chaves precisam estar ligadas.
      if (config.slot_proposal_enabled !== true || config.slot_proposal_resolution_enabled !== true) throw new Error('Proposta de horario nao esta ativa nesta empresa');
      const date = required(payload.suggested_date, 'payload.suggested_date');
      const time = required(payload.suggested_time, 'payload.suggested_time');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Data ou horario da proposta invalido');
      const parsed = new Date(date + 'T00:00:00Z');
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error('Data da proposta invalida');
      if (!Number.isInteger(Number(payload.request_version)) || Number(payload.request_version) !== Number(metadata.request_version)) throw new Error('Pedido alterado pela cliente. Atualize o quadro.');
      if (metadata.confirmation_state) throw new Error('Envio em andamento ou entrega incerta. Verifique no WhatsApp antes de tentar novamente.');
      // Futuro no fuso do tenant, antes de gastar uma chamada ao Gemini.
      const proposalStart = zonedWallToEpoch(date, time, timeZoneOf(settings));
      if (!Number.isFinite(proposalStart)) throw new Error('Data ou horario da proposta invalido');
      if (proposalStart <= Date.now()) throw new Error('O horario proposto ja passou');
      // A conversa já está em andamento: sem cumprimento nem boas-vindas ("Olá! Que alegria ter você aqui" no meio do atendimento).
      const requestedAt = new Date(row.starts_at || '');
      const horarioPedido = Number.isFinite(requestedAt.getTime()) ? new Intl.DateTimeFormat('pt-BR', { timeZone: timeZoneOf(settings),
        weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(requestedAt) : '';
      const composed = await composeWithGemini(settings, tenant, row, 'A conversa com a pessoa já está em andamento: não cumprimente, não se apresente e não use boas-vindas. Em uma ou duas frases curtas e acolhedoras, diga que o horário pedido (horario_pedido) não está disponível e proponha o novo horário informado, perguntando se pode ser. Se o novo horário for no mesmo dia, cite o dia uma vez só. Escreva a data por extenso, como está em data. O novo horário ainda não está confirmado.', { date, time },
        horarioPedido ? { horario_pedido: horarioPedido } : {});
      const text = composed.text, model = composed.model;
      const proposalId = commandId + ':' + Date.now() + ':' + Math.random().toString(36).slice(2);
      const scope = { p_tenant: tenant.id, p_channel: normalizedChannel, p_chat: externalConversationId, p_appointment: appointmentId, p_proposal_id: proposalId };
      const prepared = await httpJson('POST', supabaseUrl + '/rest/v1/rpc/magia_slot_proposal_prepare', serviceHeaders(),
        { ...scope, p_expected_version: Number(payload.request_version), p_date: date, p_time: time, p_echo_text: text });
      if (!prepared?.proposal || prepared.proposal.status !== 'sending' || prepared.already) throw new Error('Proposta nao foi preparada para envio. Atualize o quadro.');
      let sent;
      try {
        sent = await sendWhatsApp(evolution, externalConversationId, text);
        if (!sent.messageId) throw new Error('Evolution nao retornou identificador da mensagem');
      } catch (error) {
        let markFailure = '';
        try { await httpJson('POST', supabaseUrl + '/rest/v1/rpc/magia_slot_proposal_mark_uncertain', serviceHeaders(), scope); }
        catch (markError) { markFailure = String(markError?.message || markError).slice(0, 160); }
        throw new Error('Entrega nao comprovada. Verifique no WhatsApp antes de tentar novamente.'
          + (markFailure ? ' Nao foi possivel marcar a proposta como incerta (' + markFailure + '): o pedido ficou em envio e pode ser conferido apos 2 minutos.' : ''));
      }
      let finalized;
      try {
        finalized = await httpJson('POST', supabaseUrl + '/rest/v1/rpc/magia_slot_proposal_finalize', serviceHeaders(), { ...scope, p_message_id: sent.messageId });
        if (!finalized?.proposal || finalized.proposal.status !== 'sent') throw new Error('Proposta nao ativada');
      } catch (error) {
        // O envio funcionou: grava o id do provedor para a conferência não exigir que a equipe o digite.
        let markFailure = '';
        try { await httpJson('POST', supabaseUrl + '/rest/v1/rpc/magia_slot_proposal_mark_uncertain', serviceHeaders(), { ...scope, p_message_id: sent.messageId }); }
        catch (markError) { markFailure = String(markError?.message || markError).slice(0, 160); }
        throw new Error('Mensagem enviada, mas proposta nao ativada. Verifique o agendamento antes de tentar novamente.'
          + (markFailure ? ' Nao foi possivel marcar a proposta como incerta (' + markFailure + '): o pedido ficou em envio e pode ser conferido apos 2 minutos.' : ''));
      }
      const saved = await recordSentEvent({ tenant_id: tenant.id, tenant_slug: tenantSlug, channel_type: normalizedChannel,
        external_conversation_id: externalConversationId, external_message_id: sent.messageId, direction: 'outbound', sender_type: 'system',
        contact_name: row.contact_name || 'Contato', message_text: text, service: 'appointment_slot_proposed', stage: 'Horario indisponivel',
        handoff: false, response_text: null, ai_provider: 'gemini', ai_model: model, sent_by_user: null, delivery_status: 'sent',
        command_id: commandId, raw_payload: { command, appointment_id: appointmentId, proposal_id: proposalId, requested_by: user.id } });
      return { ok: true, command, appointment: finalized.appointment, proposal: finalized.proposal, saved, ...eventWarning(saved) };
    }
    const messageInfo = { source: 'template_fallback', fallback_reason: '' };
    const currentClaimPath = (claim, state) => openPath + '&metadata->>confirmation_state=eq.' + state
      + '&metadata->>confirmation_command=eq.' + encodeURIComponent(claim.confirmation_command);

    // Grava o resultado depois da entrega comprovada. O evento não é de controle: a IA continua na conversa.
    const finish = async (claimedMetadata, state, messageId, text) => {
      const now = new Date().toISOString();
      const { confirmation_echo_text: _echoText, confirmation_at: _at, ...settledMetadata } = claimedMetadata;
      const isConfirmAction = claimedMetadata.confirmation_action === 'confirm';
      const isDepositStep = isConfirmAction && depositAfterAvailability;
      const done = messageRef => ({ ...settledMetadata, confirmation_state: 'sent', confirmation_message_id: messageRef,
        ...(isDepositStep ? { deposit_requested_at: now, deposit_request_message_id: messageRef, availability_confirmed_by: user.id, availability_confirmed_at: now }
          : isConfirmAction ? { confirmed_by: user.id, confirmed_at: now }
            : { cancel_reason: 'slot_rejected', cancelled_by: user.id, cancelled_at: now }) });
      const updated = await httpJson('PATCH', currentClaimPath(claimedMetadata, state), serviceHeaders('return=representation'), {
        status: isDepositStep ? 'pending_payment' : isConfirmAction ? 'confirmed' : 'cancelled', updated_at: now, metadata: done(messageId) });
      if (updated.length !== 1) throw new Error('Mensagem enviada, mas registro alterado simultaneamente. Verifique o agendamento.');
      if (!messageId) return { ok: true, command, appointment: updated[0], resolved: true };
      const stage = isDepositStep ? 'Aguardando sinal' : isConfirmAction ? 'Agendamento confirmado' : 'Horario indisponivel';
      const saved = await recordSentEvent({ tenant_id: tenant.id, tenant_slug: tenantSlug, channel_type: normalizedChannel,
        external_conversation_id: externalConversationId, external_message_id: messageId, direction: 'outbound', sender_type: 'system',
        contact_name: row.contact_name || 'Contato', message_text: text,
        service: isDepositStep ? 'appointment_deposit_requested' : isConfirmAction ? 'appointment_request_confirmed' : 'appointment_request_rejected',
        stage, handoff: false, response_text: null,
        ai_provider: 'operator_confirmation', sent_by_user: null, delivery_status: 'sent', command_id: claimedMetadata.confirmation_command,
        raw_payload: { command, appointment_id: appointmentId, confirmed_by: user.id, appointment: updated[0], message_source: messageInfo.source,
          ...(messageInfo.fallback_reason ? { message_fallback_reason: messageInfo.fallback_reason } : {}) } });
      const flyers = isDepositStep ? await sendConfiguredFlyers({ settings, flyerIds: config.deposit_request_flyer_id, row: updated[0],
        commandId: claimedMetadata.confirmation_command, stage }) : {};
      return { ok: true, command, appointment: updated[0], saved, ...flyers, ...eventWarning(saved) };
    };

    if (payload.uncertain_resolution) {
      const checkable = metadata.confirmation_state === 'uncertain' || (metadata.confirmation_state === 'sending' && sendStuck(metadata.confirmation_at));
      if (!checkable || !metadata.confirmation_command) throw new Error('Este pedido nao tem entrega incerta para verificar');
      if (payload.uncertain_resolution === 'delivered') return await finish(metadata, metadata.confirmation_state, null, '');
      if (payload.uncertain_resolution !== 'not_delivered') throw new Error('Resolucao invalida');
      const { confirmation_state: _state, confirmation_action: _action, confirmation_command: _command, confirmation_echo_text: _echoText, confirmation_at: _at, ...cleared } = metadata;
      const updated = await httpJson('PATCH', currentClaimPath(metadata, metadata.confirmation_state), serviceHeaders('return=representation'),
        { metadata: cleared, updated_at: new Date().toISOString() });
      if (updated.length !== 1) throw new Error('Pedido alterado por outro operador. Atualize o quadro.');
      return { ok: true, command, appointment: updated[0], resolved: true };
    }
    if (metadata.confirmation_state) throw new Error('Envio em andamento ou entrega incerta. Verifique no WhatsApp antes de tentar novamente.');
    if (Number(payload.request_version) !== Number(metadata.request_version)) throw new Error('Pedido alterado pela cliente. Atualize o quadro.');
    if (isConfirm && Date.parse(row.starts_at) <= Date.now()) throw new Error('O horario deste pedido ja passou');
    const zone = timeZoneOf(settings);
    // O modelo do tenant valida a configuração, fornece os avisos obrigatórios ao Gemini e é o texto técnico de contingência.
    // O pedido de sinal vai literal: traz valores e dados de pagamento que o Gemini não pode reescrever.
    const templateText = renderAppointmentRequest(depositAfterAvailability ? config.deposit_request_template
      : isConfirm ? config.confirmation_template : config.slot_rejected_template, row, zone, TEMPLATE_INVALID_MESSAGE);
    if (isConfirm && payload.conflicts_acknowledged !== true) {
      const conflicts = await httpJson('POST', supabaseUrl + '/rest/v1/rpc/magia_appointment_request_conflicts', serviceHeaders(),
        { p_tenant: tenant.id, p_appointment: appointmentId });
      if (Array.isArray(conflicts) && conflicts.length) return { ok: true, command, requires_acknowledgement: true, conflicts };
    }
    let text = templateText;
    if (depositAfterAvailability) messageInfo.source = 'deposit_template_literal';
    else try {
      const wall = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(row.starts_at)).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
      const expected = { date: wall.year + '-' + wall.month + '-' + wall.day, time: wall.hour + ':' + wall.minute, template: templateText,
        ...(isConfirm ? { services: Array.isArray(metadata.services) ? metadata.services : [] } : {}) };
      const weekday = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, weekday: 'long' }).format(new Date(row.starts_at));
      const composed = await composeWithGemini(settings, tenant, row, isConfirm
        ? 'Escreva a mensagem confirmando o agendamento: o horário está confirmado pela equipe. Cite os serviços, a data e a hora exatos.'
        : 'Avise com empatia que o horário solicitado (data e hora fornecidas) não está disponível e peça que a pessoa informe outro dia ou horário. Não proponha nenhum horário.',
      expected, { dia_da_semana: weekday });
      text = composed.text; messageInfo.source = 'gemini'; messageInfo.model = composed.model;
    } catch (error) {
      messageInfo.fallback_reason = String(error?.message || error).slice(0, 160);
    }
    const claimedMetadata = { ...metadata, confirmation_state: 'sending', confirmation_action: isConfirm ? 'confirm' : 'reject',
      confirmation_command: commandId, confirmation_at: new Date().toISOString(), ...(config.reply_mode === 'contextual' ? { confirmation_echo_text: text } : {}) };
    const claimed = await httpJson('PATCH', openPath + '&updated_at=eq.' + encodeURIComponent(row.updated_at), serviceHeaders('return=representation'),
      { metadata: claimedMetadata, updated_at: new Date().toISOString() });
    if (claimed.length !== 1) throw new Error('Pedido alterado por outro operador. Atualize o quadro.');
    let sent;
    try {
      sent = await sendWhatsApp(evolution, externalConversationId, text);
      if (!sent.messageId) throw new Error('Evolution nao retornou identificador da mensagem');
    } catch (error) {
      await httpJson('PATCH', currentClaimPath(claimedMetadata, 'sending'), serviceHeaders(),
        { metadata: { ...claimedMetadata, confirmation_state: 'uncertain' }, updated_at: new Date().toISOString() });
      throw new Error('Entrega nao comprovada. Verifique no WhatsApp antes de tentar novamente.');
    }
    return await finish(claimedMetadata, 'sending', sent.messageId, text);
  }

  if (command === 'invite_appointment_reschedule') {
    const appointmentId = required(payload.appointment_id, 'payload.appointment_id');
    const settings = await loadTenantSettings(tenant.id);
    if (settings.appointment_outcome_tracking !== true || normalizedChannel !== 'whatsapp')
      throw new Error('Convite de remarcação indisponível para este canal ou empresa.');
    const { supabaseUrl } = supabaseConfig();
    const path = supabaseUrl + '/rest/v1/appointments?tenant_id=eq.' + encodeURIComponent(tenant.id)
      + '&id=eq.' + encodeURIComponent(appointmentId);
    const rows = await httpJson('GET', path + '&select=*', serviceHeaders());
    const row = rows?.[0];
    if (!row || row.channel_type !== normalizedChannel || row.external_conversation_id !== externalConversationId)
      throw new Error('Agendamento não pertence a este contato.');
    const previous = row.metadata?.reschedule_invite || {};
    const reconciling = payload.invite_resolution !== undefined;
    if (!reconciling && row.status !== 'no_show') throw new Error('O agendamento precisa estar marcado como falta.');
    if (!row.updated_at) throw new Error('Agendamento sem versão para controle de envio.');
    const snapshot = path + '&updated_at=eq.' + encodeURIComponent(row.updated_at);
    const patchInvite = async (filter, invitation) => {
      const updated = await httpJson('PATCH', filter, serviceHeaders('return=representation'),
        { metadata: { ...row.metadata, reschedule_invite: invitation }, updated_at: new Date().toISOString() });
      if (updated?.length !== 1) throw new Error('Agendamento alterado por outro atendente. Atualize o painel.');
      return updated[0];
    };
    const recordInvite = async (invitation, appointment) => {
      const eventId = invitation.message_id || invitation.command_id;
      const historyPath = supabaseUrl + '/rest/v1/channel_events?select=id&tenant_id=eq.' + encodeURIComponent(tenant.id)
        + '&channel_type=eq.whatsapp&external_conversation_id=eq.' + encodeURIComponent(externalConversationId)
        + '&external_message_id=eq.' + encodeURIComponent(eventId) + '&limit=1';
      const existing = await httpJson('GET', historyPath, serviceHeaders()).catch(() => []);
      const saved = existing?.[0] || await recordSentEvent({ tenant_id: tenant.id, tenant_slug: tenantSlug, channel_type: normalizedChannel,
        external_conversation_id: externalConversationId, external_message_id: eventId,
        direction: 'outbound', sender_type: 'system',
        message_text: invitation.text, service: 'appointment_reschedule_invite', stage: 'Convite para remarcar',
        handoff: false, delivery_status: 'sent', command_id: invitation.command_id, sent_by_user: invitation.actor,
        raw_payload: { command, appointment_id: appointmentId, appointment_recipient: row.contact_name || row.metadata?.customer_name } });
      return { ok: true, command, appointment, saved, ...eventWarning(saved) };
    };
    if (previous.state === 'sent') return recordInvite(previous, row);
    if (reconciling) {
      const resolution = payload.invite_resolution;
      if (!['delivered', 'not_delivered'].includes(resolution)) throw new Error('Resultado de conferência inválido.');
      const stuck = previous.state === 'sending' && sendStuck(previous.at);
      if (previous.state !== 'uncertain' && !stuck) throw new Error('O convite não está disponível para conferência.');
      if (resolution === 'not_delivered' && previous.message_id) throw new Error('O provedor já identificou o envio.');
      const invitation = { ...previous, state: resolution === 'delivered' ? 'sent' : 'not_delivered',
        reconciled_at: new Date().toISOString(), reconciled_by: user.id };
      const appointment = await patchInvite(snapshot, invitation);
      return resolution === 'delivered' ? recordInvite(invitation, appointment) : { ok: true, command, appointment };
    }
    if (previous.state && previous.state !== 'not_delivered')
      throw new Error('Confira o envio no WhatsApp antes de tentar novamente.');
    if (!messageText || messageText.length > 1000) throw new Error('Escreva uma mensagem de até 1000 caracteres.');
    if (!row.contact_name && !row.metadata?.customer_name) throw new Error('O agendamento não identifica a pessoa atendida.');
    if (!evolution?.baseUrl || !evolution.apiKey || !evolution.instance) throw new Error('WhatsApp não configurado para esta empresa.');
    const claim = { state: 'sending', at: new Date().toISOString(), command_id: commandId,
      actor: user.email || user.id, text: messageText };
    await patchInvite(snapshot + '&status=eq.no_show', claim);
    const claimPath = path + '&metadata->reschedule_invite->>command_id=eq.' + encodeURIComponent(commandId)
      + '&metadata->reschedule_invite->>state=eq.sending';
    // Só altera o convite enquanto ele ainda pertence a este envio, preservando metadados gravados em paralelo.
    const settle = async invitation => {
      const latest = (await httpJson('GET', claimPath + '&select=metadata,updated_at', serviceHeaders()))?.[0];
      if (!latest?.updated_at) throw new Error('A tentativa foi alterada durante o envio.');
      const updated = await httpJson('PATCH', claimPath + '&updated_at=eq.' + encodeURIComponent(latest.updated_at),
        serviceHeaders('return=representation'), { metadata: { ...latest.metadata, reschedule_invite: invitation }, updated_at: new Date().toISOString() });
      if (updated?.length !== 1) throw new Error('A tentativa foi alterada durante o envio.');
      return updated[0];
    };
    let providerId;
    let invitation;
    let appointment;
    try {
      providerId = (await sendWhatsApp(evolution, externalConversationId, messageText)).messageId;
      if (!providerId) throw new Error('Envio sem identificador da Evolution.');
      invitation = { ...claim, state: 'sent', message_id: providerId };
      appointment = await settle(invitation);
    } catch (_) {
      try { await settle({ ...claim, state: 'uncertain', ...(providerId ? { message_id: providerId } : {}) }); } catch (_) {}
      throw new Error('Entrega incerta. Confira no WhatsApp antes de repetir o envio.');
    }
    return recordInvite(invitation, appointment);
  }

  if (command === 'confirm_payment_signal') {
    const appointmentId = required(payload.appointment_id, 'payload.appointment_id');
    const settings = await loadTenantSettings(tenant.id);
    // Opt-in only. Preserve the existing confirmation path for every other client.
    if (settings.whatsapp_processing_mode === 'conversation_core_v1') {
      if (normalizedChannel !== 'whatsapp') throw new Error('Canal incorreto para este agendamento');
      const { supabaseUrl } = supabaseConfig();
      const appointmentPath = supabaseUrl + '/rest/v1/appointments?tenant_id=eq.' + encodeURIComponent(tenant.id)
        + '&id=eq.' + encodeURIComponent(appointmentId);
      const rows = await httpJson('GET', appointmentPath + '&select=*', serviceHeaders());
      const row = rows[0];
      if (!row || row.channel_type !== normalizedChannel || row.external_conversation_id !== externalConversationId) {
        throw new Error('Agendamento nao pertence a esta conversa/canal');
      }
      if (row.status === 'confirmed') return { ok: true, command, already_confirmed: true, appointment: row };
      // No sinal em 3 etapas a equipe também confirma o sinal pago no espaço, sem comprovante (pending_payment).
      // aguardando_verificacao é o nome antigo de payment_reported no painel.
      const signalStatuses = settings.appointment_request?.deposit_after_availability === true
        ? ['payment_reported', 'aguardando_verificacao', 'pending_payment'] : ['payment_reported'];
      if (!signalStatuses.includes(row.status)) throw new Error('Aguardando cliente informar o sinal');
      const initialStatus = row.status;
      const versionPath = appointmentPath + '&status=eq.' + encodeURIComponent(initialStatus) + '&updated_at=eq.' + encodeURIComponent(row.updated_at);
      const { signal_confirmation_state: signalState, signal_confirmation_command: _command, signal_confirmation_at: signalAt,
        payment_confirmed_by: _confirmedBy, ...cleared } = row.metadata || {};
      if (payload.uncertain_resolution !== undefined) {
        // Conferência humana da entrega: registra o que a equipe viu no WhatsApp e nunca reenvia.
        const resolution = payload.uncertain_resolution;
        if (!['delivered', 'not_delivered'].includes(resolution)) throw new Error('Resolucao invalida');
        if (signalState !== 'uncertain' && !(signalState === 'sending' && sendStuck(signalAt))) throw new Error('Este sinal nao tem entrega incerta para verificar');
        const now = new Date().toISOString();
        const settled = await httpJson('PATCH', versionPath, serviceHeaders('return=representation'), resolution === 'delivered'
          ? { status: 'confirmed', updated_at: now, metadata: { ...cleared, signal_confirmation_state: 'sent', payment_confirmed_by: user.id,
            payment_status: 'confirmed_by_operator', payment_confirmed_at: now } }
          : { updated_at: now, metadata: cleared });
        if (settled.length !== 1) throw new Error('Agendamento alterado por outro operador. Atualize o quadro.');
        return { ok: true, command, resolved: true, appointment: settled[0] };
      }
      if (signalState) throw new Error('Confirmacao em andamento ou entrega incerta. Verifique antes de reenviar.');
      const configuredText = paymentSignalConfirmationMessage(settings);
      const confirmationText = /\{(nome|servicos|data|hora)\}/.test(configuredText)
        ? renderAppointmentRequest(configuredText, row, timeZoneOf(settings), TEMPLATE_INVALID_MESSAGE)
        : configuredText;
      const claimedMetadata = { ...row.metadata, signal_confirmation_state: 'sending',
        signal_confirmation_command: commandId, signal_confirmation_at: new Date().toISOString(), payment_confirmed_by: user.id };
      const claimed = await httpJson('PATCH', versionPath, serviceHeaders('return=representation'),
      { metadata: claimedMetadata, updated_at: new Date().toISOString() });
      if (claimed.length !== 1) throw new Error('Agendamento alterado por outro operador. Atualize o quadro.');
      let sent;
      try {
        sent = await sendWhatsApp(evolution, externalConversationId, confirmationText);
        if (!sent.messageId) throw new Error('Evolution nao retornou identificador da mensagem');
      } catch (error) {
        await httpJson('PATCH', appointmentPath, serviceHeaders(), { metadata: {
          ...claimedMetadata, signal_confirmation_state: 'uncertain' }, updated_at: new Date().toISOString() });
        throw new Error('Entrega da confirmacao nao comprovada. Verifique no WhatsApp antes de tentar novamente.');
      }
      const updated = await httpJson('PATCH', appointmentPath + '&status=eq.' + encodeURIComponent(initialStatus), serviceHeaders('return=representation'), {
        status: 'confirmed', updated_at: new Date().toISOString(), metadata: { ...claimedMetadata,
          signal_confirmation_state: 'sent', confirmation_message_id: sent.messageId,
          payment_status: 'confirmed_by_operator', payment_confirmed_at: new Date().toISOString() },
      });
      if (updated.length !== 1) throw new Error('Mensagem enviada, mas registro alterado simultaneamente. Verifique o agendamento antes de repetir.');
      const event = { tenant_id: tenant.id, tenant_slug: tenantSlug, channel_type: normalizedChannel,
        external_conversation_id: externalConversationId, external_message_id: sent.messageId,
        direction: 'outbound', sender_type: 'system', contact_name: row.contact_name || 'Contato',
        message_text: confirmationText, service: 'appointment_payment_confirmed',
        stage: 'Agendamento confirmado', handoff: true, response_text: null, ai_provider: 'operator_confirmation',
        sent_by_user: user.email || user.id, delivery_status: 'sent', command_id: commandId,
        raw_payload: { command, appointment_id: appointmentId, confirmed_by: user.id, appointment: updated[0] } };
      // Evento de controle do atendimento (handoff): se não for gravado, a IA continuaria na conversa. O erro continua visível.
      const saved = await insertEvent(event);
      const flyers = await sendConfiguredFlyers({ settings, flyerIds: settings.payment?.confirmation_flyer_id, row: updated[0], commandId,
        stage: 'Agendamento confirmado' });
      return { ok:true, command, appointment: updated[0], saved, ...flyers };
    }
    const confirmationText = messageText || paymentSignalConfirmationMessage(settings);

    const sent = normalizedChannel === 'telegram'
      ? await sendTelegram(token, externalConversationId, confirmationText)
      : normalizedChannel === 'whatsapp'
        ? await sendWhatsApp(evolution, externalConversationId, confirmationText)
        : await sendInstagram(token, externalConversationId, confirmationText);

    const appointment = await confirmAppointment(tenant.id, appointmentId);
    const event = {
      tenant_id: tenant.id,
      tenant_slug: tenantSlug,
      channel_type: normalizedChannel,
      external_conversation_id: externalConversationId,
      external_message_id: sent.messageId || commandId,
      direction: 'outbound',
      sender_type: 'system',
      contact_name: payload.contact_name || 'Contato',
      message_text: confirmationText,
      service: 'appointment_payment_confirmed',
      stage: 'Agendamento confirmado',
      handoff: true,
      response_text: null,
      ai_provider: 'operator_confirmation',
      ai_model: null,
      ai_error: '',
      ai_usage: {},
      sent_by_user: payload.sent_by_user || user.email || 'Operador Mag.IA',
      delivery_status: 'sent',
      command_id: commandId,
      raw_payload: {
        command,
        appointment_id: appointmentId,
        confirmed_by: payload.sent_by_user || user.email || 'Operador Mag.IA',
        appointment,
        sent,
      },
    };
    const saved = await insertEvent(event);
    return { ok: true, command, tenant_slug: tenantSlug, channel_type: normalizedChannel, command_id: commandId, external_message_id: event.external_message_id, appointment, saved };
  }

  if (command === 'assign_conversation') {
    const assignee = payload.assignee || {};
    const assigneeName = assignee.name || payload.assignee_name || payload.sent_by_user || user.email || 'Atendimento humano';
    const request = normalizedChannel === 'whatsapp' ? (await loadTenantSettings(tenant.id)).appointment_request : null;
    const reviewOnly = request?.mode === 'operator_confirmation' && request.team_review_control === 'manual_reply';
    const event = {
      tenant_id: tenant.id,
      tenant_slug: tenantSlug,
      channel_type: normalizedChannel,
      external_conversation_id: externalConversationId,
      external_message_id: commandId,
      direction: 'outbound',
      sender_type: 'system',
      contact_name: payload.contact_name || 'Contato',
      message_text: messageText,
      service: reviewOnly ? 'atendimento_humano' : 'conversation_assigned',
      stage: reviewOnly ? 'Conversas IA' : 'Atendimento humano',
      handoff: !reviewOnly,
      response_text: null,
      ai_provider: reviewOnly ? 'operator_review' : 'human_lock',
      ai_model: null,
      ai_error: '',
      ai_usage: {},
      sent_by_user: reviewOnly ? null : assigneeName,
      delivery_status: 'assigned',
      command_id: commandId,
      raw_payload: reviewOnly ? { command, team_review_requested: true, requested_by: user.id, reviewer: { id: assignee.id || null, name: assigneeName } } : {
        command,
        assigned_by: user.email || 'Operador Mag.IA',
        assignee: {
          id: assignee.id || null,
          name: assigneeName,
          role: assignee.role || null,
        },
      },
    };
    const saved = await insertEvent(event);
    return { ok: true, command, tenant_slug: tenantSlug, channel_type: normalizedChannel, command_id: commandId, external_message_id: event.external_message_id, saved };
  }

  const sent = attachment
    ? await sendWhatsAppMedia(evolution, externalConversationId, attachment, await signAttachmentUrl(attachment), messageText)
    : normalizedChannel === 'telegram'
      ? await sendTelegram(token, externalConversationId, messageText)
      : normalizedChannel === 'whatsapp'
        ? await sendWhatsApp(evolution, externalConversationId, messageText)
        : await sendInstagram(token, externalConversationId, messageText);

  const event = {
    tenant_id: tenant.id,
    tenant_slug: tenantSlug,
    channel_type: normalizedChannel,
    external_conversation_id: externalConversationId,
    external_message_id: sent.messageId || commandId,
    direction: 'outbound',
    // A resposta manual passa por magia_record_turn_control_event, que aceita só 'human' ou 'system'.
    sender_type: 'human',
    contact_name: payload.contact_name || 'Contato',
    message_text: attachment ? (messageText || '[' + attachment.category + ']') : messageText,
    service: payload.service || 'manual_reply',
    stage: payload.stage || 'Atendimento humano',
    handoff: true,
    response_text: null,
    sent_by_user: payload.sent_by_user || user.email || 'Operador Mag.IA',
    delivery_status: 'sent',
    command_id: commandId,
    raw_payload: {
      command,
      payload: { ...payload, message_text: undefined },
      sent,
      ...(attachment ? { media: { kind: attachment.category, category: attachment.category, status: 'stored', verified: true, bucket: attachment.bucket,
        storagePath: attachment.storagePath, fileName: attachment.fileName, mimeType: attachment.mimeType, size: attachment.size,
        caption: messageText, origin: 'manual_reply' } } : {}),
    },
  };

  return { ok: true, command, tenant_slug: tenantSlug, channel_type: normalizedChannel, command_id: commandId, external_message_id: event.external_message_id,
    ...await recordManualReply(event) };
}

try {
  return { json: await main(this.helpers) };
} catch (error) {
  return { json: { ok: false, error: error.message || String(error) } };
}
