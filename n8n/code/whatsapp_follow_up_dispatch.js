// Runs from the shared schedule workflow. All writes are fenced by the lease
// returned by magia_claim_followup_jobs, so concurrent n8n executions cannot send twice.
function env(name, fallback = '') {
  try { return String($env[name] || fallback).trim(); } catch (_) { return fallback; }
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
function trimText(value, limit = 900) { return String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit); }
// The generator may decline (action skip): an empty reply is never sent. The old shape ({reply}) still sends.
function parseReply(value) {
  const text = String(value || '').trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed.action === 'skip') return '';
    return trimText(parsed.reply || parsed.text || '');
  } catch (_) {
    const match = text.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
    return trimText(match ? JSON.parse('"' + match[1] + '"') : text.replace(/^```(?:json)?|```$/g, ''));
  }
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
// >>> shared_dispatch_http
// Acesso HTTP dos disparadores agendados: chamada genérica e atalhos do Supabase. Usa o env e o this do nó e o
// módulo http_exchange.
async function request(method, url, headers = {}, body = undefined) {
  return httpExchange(this.helpers, { method, url, headers, ...(body === undefined ? {} : { body }), json: true, timeout: 30000 });
}

const supabaseUrl = env('SUPABASE_URL').replace(/\/$/, '');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
if (!supabaseUrl || !serviceKey) throw new Error('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente');
const headers = { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' };
const rpc = (name, payload) => request.call(this, 'POST', supabaseUrl + '/rest/v1/rpc/' + name, headers, payload);
const get = path => request.call(this, 'GET', supabaseUrl + '/rest/v1/' + path, headers);
const post = (path, body) => request.call(this, 'POST', supabaseUrl + '/rest/v1/' + path, { ...headers, Prefer: 'return=representation' }, body);

// WhatsApp do cliente do job: credencial completa e canal ativo da mesma instância (external_id ou alias em config).
// Conferido antes do Gemini, para não gastar chamada. Usa os módulos tenant_credentials e tenant_identity.
const whatsappSender = async job => {
  const sender = evolutionFor(job.tenant_slug);
  if (!sender.baseUrl || !sender.apiKey || !sender.instance) return { error: 'evolution_credentials' };
  const channels = await get('channels?select=external_id,config&tenant_id=eq.' + encodeURIComponent(job.tenant_id) + '&type=eq.whatsapp&status=eq.active&limit=50');
  const active = (Array.isArray(channels) ? channels : []).some(row => channelMatchesInstance(row, sender.instance));
  return active ? sender : { error: 'channel_mismatch' };
};
const sendWhatsappText = async (sender, job, text) => {
  const sent = await request.call(this, 'POST', sender.baseUrl + '/message/sendText/' + encodeURIComponent(sender.instance),
    { apikey: sender.apiKey, 'Content-Type': 'application/json' },
    { number: String(job.external_conversation_id).replace(/@s\.whatsapp\.net$/, ''), text });
  const messageId = sent?.key?.id || sent?.message?.key?.id || sent?.id;
  if (!messageId) throw new Error('Evolution nao retornou o id da mensagem');
  return String(messageId);
};
// A mensagem já saiu: se o evento não puder ser gravado, devolve o erro com o id do provedor, para quem chama marcar
// o job como incerto (nunca reenvia).
const recordSentMessage = async (job, messageId, fields) => {
  try {
    const saved = await post('channel_events', {
      tenant_id: job.tenant_id, tenant_slug: job.tenant_slug, channel_type: 'whatsapp', external_conversation_id: job.external_conversation_id,
      external_message_id: messageId, direction: 'outbound', sender_type: 'assistant', contact_name: job.contact_name || 'Contato',
      handoff: false, delivery_status: 'sent', ...fields,
    });
    return { eventId: (Array.isArray(saved) ? saved[0] : saved)?.id || null, error: '' };
  } catch (error) {
    return { eventId: null, error: 'sent_event_not_recorded:' + messageId + ':' + String(error?.message || error).slice(0, 200) };
  }
};
// <<< shared_dispatch_http
const patch = (path, body) => request.call(this, 'PATCH', supabaseUrl + '/rest/v1/' + path, { ...headers, Prefer: 'return=representation' }, body);

// >>> shared_tenant_identity
// Funções puras projetadas nos nós n8n; manter autocontidas.
function normalizeInstanceKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

function channelMatchesInstance(channel, instance) {
  const expected = normalizeInstanceKey(instance);
  if (!expected) return false;
  const config = channel?.config && typeof channel.config === 'object' ? channel.config : {};
  return [channel?.external_id, config.instance_name, config.instance, config.evolution_instance, config.instance_id, config.instanceId]
    .filter(Boolean).map(normalizeInstanceKey).includes(expected);
}
// <<< shared_tenant_identity

async function finish(job, status, eventId = null, error = '') {
  return rpc('magia_finish_followup_job', { p_job: job.id, p_lease: job.lease_token, p_status: status, p_event: eventId, p_error: error });
}

// >>> shared_quiet_hours
// Horário de silêncio das mensagens que a empresa envia por iniciativa própria (follow-ups e disparos), no fuso do tenant:
// 21:00-06:00 por padrão; settings.follow_up_quiet_hours = { start: 'HH:MM', end: 'HH:MM' } troca a janela, e início igual
// ao fim a desliga. Projetado pelo build nos dois despachantes; edite aqui e copie para as regiões (ver
// scripts/lib/shared_regions.cjs). As mensagens de agendamento usam a mesma regra no banco (magia_quiet_hours_active).
const DEFAULT_FOLLOW_UP_QUIET_HOURS = { start: '21:00', end: '06:00' };
function clockMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
function localMinutes(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  return Number(parts.find(part => part.type === 'hour').value) * 60 + Number(parts.find(part => part.type === 'minute').value);
}
// Fim da janela em curso, ou null fora dela.
function quietWindowEnd(settings, now = new Date()) {
  const configured = settings.follow_up_quiet_hours;
  const custom = [clockMinutes(configured?.start), clockMinutes(configured?.end)];
  const [start, end] = custom.every(value => value !== null) ? custom
    : [clockMinutes(DEFAULT_FOLLOW_UP_QUIET_HOURS.start), clockMinutes(DEFAULT_FOLLOW_UP_QUIET_HOURS.end)];
  if (start === end) return null;
  let current;
  try { current = localMinutes(now, String(settings.timezone || '').trim() || 'America/Sao_Paulo'); }
  catch (_) { current = localMinutes(now, 'America/Sao_Paulo'); }
  const inside = start < end ? current >= start && current < end : current >= start || current < end;
  if (!inside) return null;
  const due = new Date(now.getTime() + ((end - current + 1440) % 1440) * 60000);
  due.setUTCSeconds(0, 0);
  return due;
}
// O fuso do tenant fica na coluna timezone de tenant_settings; sem ela, vale o que estiver em settings.
function tenantSettingsFromRows(rows) {
  const row = Array.isArray(rows) ? rows[0] : null;
  return { ...(row?.settings || {}), ...(row?.timezone ? { timezone: String(row.timezone) } : {}) };
}
// <<< shared_quiet_hours

// Nada foi gerado nem enviado: o job volta para a fila com novo vencimento, cercado pelo lease da reserva.
async function returnToQueue(job, due, reason) {
  const rows = await patch('follow_up_jobs?id=eq.' + encodeURIComponent(job.id) + '&lease_token=eq.' + encodeURIComponent(job.lease_token)
    + '&status=eq.processing', { status: 'pending', due_at: due.toISOString(), lease_token: null, locked_until: null,
      error: reason, updated_at: new Date().toISOString() });
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error('FOLLOW_UP_RETURN_TO_QUEUE_FAILED');
  return due;
}
async function deferForQuietHours(job, settings) {
  const due = quietWindowEnd(settings);
  return due ? returnToQueue(job, due, 'quiet_hours_deferred') : null;
}

// Falha passageira antes do envio: cota recusada, limite, saldo ou queda do Gemini, banco ou rede. attempt_count, que cada
// reserva soma, limita as tentativas; as conferências (conversa mudou, agendamento, horário de silêncio) se repetem em todas.
const RETRY_DELAY_MINUTES = [15, 30, 60, 120];
const TRANSIENT_NETWORK_CODES = ['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'];
function isTransientFailure(error) {
  const status = httpErrorStatus(error);
  return String(error?.message || '').startsWith('GEMINI_QUOTA_DEFERRED:') || [402, 408, 429].includes(status) || status >= 500
    || TRANSIENT_NETWORK_CODES.includes(String(error?.code || ''));
}
async function retryLater(job, reason) {
  const rows = await get('follow_up_jobs?select=attempt_count&id=eq.' + encodeURIComponent(job.id)
    + '&tenant_id=eq.' + encodeURIComponent(job.tenant_id) + '&limit=1');
  const delay = RETRY_DELAY_MINUTES[Number(rows?.[0]?.attempt_count) - 1];
  return delay ? returnToQueue(job, new Date(Date.now() + delay * 60000), ('retry:' + reason).slice(0, 500)) : null;
}

async function conversationChanged(job) {
  const rows = await get('channel_events?select=direction,sender_type,handoff,service,ai_provider,created_at'
    + '&tenant_id=eq.' + encodeURIComponent(job.tenant_id)
    + '&channel_type=eq.' + encodeURIComponent(job.channel_type)
    + '&external_conversation_id=eq.' + encodeURIComponent(job.external_conversation_id)
    + '&created_at=gt.' + encodeURIComponent(job.anchor_created_at)
    + '&order=created_at.asc&limit=100');
  return Array.isArray(rows) && rows.some(row =>
    (row.direction === 'inbound' && row.sender_type === 'contact') || row.handoff === true
    || row.service === 'conversation_closed' || row.ai_provider === 'conversation_closed');
}

// The reply the job is anchored to carries the customer's validated end of conversation (CORE grounding).
async function customerEnded(job) {
  const rows = await get('channel_events?select=raw_payload&id=eq.' + encodeURIComponent(job.anchor_event_id)
    + '&tenant_id=eq.' + encodeURIComponent(job.tenant_id) + '&limit=1');
  const value = rows?.[0]?.raw_payload?.grounding?.customer_disposition?.value;
  // Adiamento ('deferred') nao encerra: o gerador retoma a conversa com tom acolhedor.
  return ['closed', 'declined'].includes(value) ? value : '';
}

// Vendas: o tenant decide (settings.sales_follow_up.disposition_actions.deferred_by_customer = 'resume') que quem ADIA recebe uma
// retomada escrita pela IA. So vale quando a ancora do job registra o adiamento; o silencio do cliente segue com o texto configurado.
async function resumesAfterDeferral(job, settings) {
  if (settings.sales_follow_up?.disposition_actions?.deferred_by_customer !== 'resume') return false;
  const rows = await get('channel_events?select=raw_payload&id=eq.' + encodeURIComponent(job.anchor_event_id)
    + '&tenant_id=eq.' + encodeURIComponent(job.tenant_id) + '&limit=1');
  return rows?.[0]?.raw_payload?.follow_up_disposition === 'deferred_by_customer';
}
// Uma unica retomada apos o adiamento: as demais etapas pendentes da mesma ancora (mesmo tenant) deixam de valer.
async function cancelRemainingSteps(job, reason) {
  try {
    await patch('follow_up_jobs?tenant_id=eq.' + encodeURIComponent(job.tenant_id)
      + '&channel_type=eq.' + encodeURIComponent(job.channel_type)
      + '&external_conversation_id=eq.' + encodeURIComponent(job.external_conversation_id)
      + '&anchor_event_id=eq.' + encodeURIComponent(job.anchor_event_id) + '&status=eq.pending',
      { status: 'cancelled', error: reason, updated_at: new Date().toISOString() });
  } catch (_) { }
}

async function hasFutureAppointment(job) {
  const inactive = '(cancelled,canceled,cancelado,cancelada,completed,done,no_show)';
  const rows = await get('appointments?select=id,status,starts_at'
    + '&tenant_id=eq.' + encodeURIComponent(job.tenant_id)
    + '&channel_type=eq.' + encodeURIComponent(job.channel_type)
    + '&external_conversation_id=eq.' + encodeURIComponent(job.external_conversation_id)
    + '&starts_at=gt.' + encodeURIComponent(new Date().toISOString())
    + '&status=not.in.' + encodeURIComponent(inactive)
    + '&limit=1');
  return Array.isArray(rows) && rows.length > 0;
}

async function protectedEligibility(job, settings) {
  if (settings.conversation_capability === 'sales_v1') {
    const result = await rpc('magia_validate_sales_followup', { p_job: job.id, p_lease: job.lease_token });
    return result?.allowed === true;
  }
  if (settings.contact_exclusion_enabled === true || settings.contact_exclusion_enabled === 'true') {
    const result = await rpc('magia_contact_exclusion_status', { p_tenant: job.tenant_id, p_chat: job.external_conversation_id });
    return result?.blocked === false;
  }
  return true;
}

function salesFollowUp(job, settings) {
  // Neutral tenant-approved messages avoid interpreting documents or inventing stock/credit facts.
  const text = settings.sales_follow_up?.messages?.[job.step_key];
  if (typeof text !== 'string' || !text.trim() || text.length > 900) throw new Error('Sales follow-up message missing');
  return { reply: text.trim(), model: null, usage: {} };
}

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

async function generate(job, settings, history) {
  const model = String(settings.ai_model || env('GEMINI_MODEL', 'gemini-2.5-flash')).trim();
  const apiKey = geminiKeyFor(job.tenant_slug);
  const prompt = String(settings.system_prompt || '').trim();
  if (!apiKey || !prompt || !/^gemini-[a-z0-9.-]+$/i.test(model)) throw new Error('Prompt, modelo ou GEMINI_API_KEY ausente');
  const input = {
    mode: 'follow_up', step: job.step_key, objective: job.objective, contact_name: job.contact_name || '',
    conversation: history.map(row => ({ direction: row.direction, text: row.message_text, at: row.created_at })),
    rules: [
      'Este envio e uma retomada da conversa, horas depois: nao responda a ultima mensagem como se fosse agora.',
      'Nunca escreva despedida ou agradecimento (por nada, obrigada pela preferencia, tenha um otimo dia): isso nao e retomada.',
      'Se o cliente encerrou a conversa, recusou a oferta ou nao houver o que retomar, retorne action skip com reply vazio.',
      'Se o cliente apenas adiou a decisao (disse que vai pensar, que avisa ou que volta depois), nao e recusa: retorne action send com uma retomada acolhedora e educada, escrita por voce conforme o contexto, que retome o ponto em que a conversa parou, sem cobrar resposta, e respeite a personalidade do system prompt.',
      'Se o cliente demonstrou irritacao ou reclamou do atendimento, ou se ficou esperando algo que o negocio prometeu e nao enviou (fotos, modelos, valores, retorno), uma retomada automatica piora a situacao: retorne action skip.',
      'Escreva uma unica mensagem curta, em portugues do Brasil.',
      'Respeite integralmente a personalidade, fatos e limites do system prompt.',
      'Nao invente preco, disponibilidade, desconto, endereco ou pagamento.',
      'Nao diga que o cliente sumiu e nao mencione tempo de espera.',
      'Nao envie se a conversa exigir humano, pagamento, cancelamento ou remarcacao: retorne action skip.',
      'Retorne JSON com action (send ou skip) e reply.'
    ],
  };
  const geminiPayload = {
      system_instruction: { parts: [{ text: prompt }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
      generationConfig: { temperature: 0.35, ...geminiShortReplyConfig(model), responseMimeType: 'application/json',
        responseSchema: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: ['send', 'skip'] }, reply: { type: 'STRING' } }, required: ['action', 'reply'] } },
  };
  // Nenhuma chamada sai sem reserva; a recusa leva a mesma marca das mensagens de agendamento e volta para a fila.
  const quota = await reserveGeminiCall({ env, rpc, tenantId: job.tenant_id, dailyLimit: settings.gemini_daily_limit, model,
    operation: 'followup:' + job.id, payload: geminiPayload });
  if (!quota.allowed) throw new Error('GEMINI_QUOTA_DEFERRED:' + quota.reason);
  let body;
  try {
    body = await request.call(this, 'POST', 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
      { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, geminiPayload);
  } catch (error) {
    await releaseGeminiCall(rpc, quota.lease, geminiReleaseOutcome(error));
    throw error;
  }
  await releaseGeminiCall(rpc, quota.lease, 'success');
  // Custo por tenant (ai_usage_by_model): só números. A falha é ignorada, porque é só medição.
  if (Number(body?.usageMetadata?.promptTokenCount) > 0) {
    const usage = body.usageMetadata;
    await rpc('magia_record_ai_usage', { p_tenant: job.tenant_id, p_calls: [{ model, operation: 'follow_up',
      input_tokens: Number(usage.promptTokenCount), cached_tokens: Number(usage.cachedContentTokenCount) || 0,
      output_tokens: (Number(usage.candidatesTokenCount) || 0) + (Number(usage.thoughtsTokenCount) || 0) }] }).catch(() => null);
  }
  const candidate = body?.candidates?.[0];
  if (!candidate || candidate.finishReason !== 'STOP') throw new Error('Gemini nao concluiu o follow-up');
  const text = candidate.content?.parts?.filter(part => !part.thought).map(part => part.text || '').join('') || '';
  const reply = parseReply(text);
  if (!reply) return { skip: true, model, usage: body.usageMetadata || {} };
  if (reply.length > 900 || /\[HUMANO_SOLICITADO\]|\[ACAO:/i.test(reply)) throw new Error('Resposta de follow-up invalida');
  return { reply, model, usage: body.usageMetadata || {} };
}

const jobs = await rpc('magia_claim_followup_jobs', { p_limit: 20 });
const outcome = [];
for (const job of Array.isArray(jobs) ? jobs : []) {
  let sendAttempted = false, aiResume = false;
  try {
    const settings = tenantSettingsFromRows(await get('tenant_settings?select=settings,timezone&tenant_id=eq.' + encodeURIComponent(job.tenant_id) + '&limit=1'));
    const sales = settings.conversation_capability === 'sales_v1';
    const quietUntil = await deferForQuietHours(job, settings);
    if (quietUntil) {
      outcome.push({ id: job.id, status: 'deferred', reason: 'quiet_hours', due_at: quietUntil.toISOString() });
      continue;
    }
    if (!await protectedEligibility(job, settings)) {
      await finish(job, 'cancelled', null, 'contact_or_sales_blocked');
      outcome.push({ id: job.id, status: 'cancelled', reason: 'contact_or_sales_blocked' });
      continue;
    }
    if (await conversationChanged(job)) {
      await finish(job, 'cancelled', null, 'conversation_control_changed');
      outcome.push({ id: job.id, status: 'cancelled' });
      continue;
    }
    const ended = await customerEnded(job);
    if (ended) {
      await finish(job, 'cancelled', null, 'customer_' + ended);
      outcome.push({ id: job.id, status: 'cancelled', reason: 'customer_' + ended });
      continue;
    }
    if (!sales && await hasFutureAppointment(job)) {
      await finish(job, 'cancelled', null, 'appointment_exists');
      outcome.push({ id: job.id, status: 'cancelled', reason: 'appointment_exists' });
      continue;
    }
    aiResume = sales && await resumesAfterDeferral(job, settings);
    // Registros do sistema (versão do atendimento, avisos internos) não são conversa e tomavam lugar das falas no limite.
    const [history, sender] = await Promise.all([
      sales && !aiResume ? [] : get('channel_events?select=direction,message_text,created_at&sender_type=neq.system&tenant_id=eq.' + encodeURIComponent(job.tenant_id)
        + '&channel_type=eq.whatsapp&external_conversation_id=eq.' + encodeURIComponent(job.external_conversation_id)
        + '&order=created_at.desc&limit=16'),
      whatsappSender(job),
    ]);
    if (sender.error) throw new Error('config_invalid:' + sender.error);
    const generated = sales && !aiResume ? salesFollowUp(job, settings)
      : await generate.call(this, job, settings, Array.isArray(history) ? history.reverse() : []);
    if (generated.skip) {
      await finish(job, 'cancelled', null, 'follow_up_not_applicable');
      if (aiResume) await cancelRemainingSteps(job, 'follow_up_not_applicable');
      outcome.push({ id: job.id, status: 'cancelled', reason: 'follow_up_not_applicable' });
      continue;
    }
    if (await conversationChanged(job)) {
      await finish(job, 'cancelled', null, 'conversation_control_changed_before_send');
      outcome.push({ id: job.id, status: 'cancelled' });
      continue;
    }
    if (!sales && await hasFutureAppointment(job)) {
      await finish(job, 'cancelled', null, 'appointment_exists_before_send');
      outcome.push({ id: job.id, status: 'cancelled', reason: 'appointment_exists' });
      continue;
    }
    if (!await protectedEligibility(job, settings)) {
      await finish(job, 'cancelled', null, 'contact_or_sales_blocked_before_send');
      outcome.push({ id: job.id, status: 'cancelled', reason: 'contact_or_sales_blocked_before_send' });
      continue;
    }
    // The window may have started while the message was being prepared.
    const quietBeforeSend = await deferForQuietHours(job, settings);
    if (quietBeforeSend) {
      outcome.push({ id: job.id, status: 'deferred', reason: 'quiet_hours', due_at: quietBeforeSend.toISOString() });
      continue;
    }
    sendAttempted = true;
    const messageId = await sendWhatsappText(sender, job, generated.reply);
    const recorded = await recordSentMessage(job, messageId, {
      message_text: generated.reply, service: 'follow_up', stage: 'Follow-up ' + job.step_key,
      ai_provider: sales && !aiResume ? 'configured_follow_up' : 'gemini_follow_up', ai_model: generated.model, ai_usage: generated.usage,
      raw_payload: { follow_up: { job_id: job.id, step_key: job.step_key, objective: job.objective, anchor_event_id: job.anchor_event_id } },
    });
    if (recorded.error) {
      await finish(job, 'uncertain', null, recorded.error).catch(() => {});
      if (aiResume) await cancelRemainingSteps(job, 'resume_after_deferral_uncertain');
      outcome.push({ id: job.id, status: 'uncertain', error: recorded.error, external_message_id: messageId });
      continue;
    }
    await finish(job, 'sent', recorded.eventId);
    if (aiResume) await cancelRemainingSteps(job, 'resume_after_deferral_sent');
    outcome.push({ id: job.id, status: 'sent', step: job.step_key });
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    // Sending can have unknown delivery after a transport failure; do not retry it blindly.
    const status = sendAttempted ? 'uncertain' : 'failed';
    const retryAt = !sendAttempted && isTransientFailure(error) ? await retryLater(job, message).catch(() => null) : null;
    if (retryAt) {
      outcome.push({ id: job.id, status: 'retry', reason: message, due_at: retryAt.toISOString() });
      continue;
    }
    await finish(job, status, null, message).catch(() => {});
    if (aiResume && status === 'uncertain') await cancelRemainingSteps(job, 'resume_after_deferral_uncertain');
    outcome.push({ id: job.id, status, error: message });
  }
}
return outcome.map(item => ({ json: item }));
