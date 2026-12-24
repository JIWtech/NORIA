// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Cliente HTTP dos motores (httpJson, com retry e reserva para o Gemini) e
// descrição segura de falhas; mais os auxiliares mediaError, tenantEnvSuffix e geminiApiKey. Lê do motor: helpers,
// tenantSlug e markGeminiPhysicalUsage; usa env, supabaseRaisedToken e os módulos http_diagnostics e gemini_rate_limit.
function httpGeminiMetadata(url, payload, options = {}) {
  const match = String(url || '').match(/\/models\/([^/:?]+):/);
  const instruction = String(payload?.system_instruction?.parts?.[0]?.text || '');
  let operation = options.operation || 'gemini_generate';
  if (instruction.startsWith('NORIA_DIALOGUE_PLAN')) operation = 'dialogue_plan';
  else if (instruction.startsWith('NORIA_DIALOGUE_WRITE')) operation = 'dialogue_compose';
  else if (instruction.startsWith('NORIA_DIALOGUE_AUDIT')) operation = 'dialogue_audit';
  else if (payload?.contents?.some?.(content => content?.parts?.some?.(part => part?.inlineData))) operation = 'gemini_media';
  return { model: options.model || match?.[1] || null, operation };
}

// Falha HTTP fora do Gemini descrita sem dados sensíveis: provedor, operação, método, rota normalizada por modelo fixo
// (nunca o caminho real, filtros, host ou instância), status e código técnico sanitizado.
// Rejeição explícita do provedor de WhatsApp (4xx num envio) comprova que a mensagem não foi entregue. Timeout, 408, 425, 429,
// 5xx ou falta de resposta continuam incertos. Qualquer parte já aceita pelo provedor também mantém a reconciliação.
function turnDeliveryRejectedByProvider(error, { sendAttempted, providerAccepted, deliveryConfirmed } = {}) {
  const http = error?.noria_http;
  if (!sendAttempted || providerAccepted || deliveryConfirmed || !http || http.provider !== 'external') return false;
  if (!/^\/message\/send[A-Za-z]+(?:\/\{id\})?$/.test(String(http.route || ''))) return false;
  const status = Number(http.status);
  return Number.isInteger(status) && status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}

function httpFailureDescriptor(url, method, error, operation = 'http_request') {
  // Leitura simples da URL: não depende do construtor URL do ambiente do nó.
  const parse = value => { const m = /^https?:\/\/([^/?#]+)([^?#]*)/i.exec(String(value || '')); return m ? { host: m[1].toLowerCase(), pathname: m[2] || '/' } : null; };
  const parsed = parse(url);
  const supabaseHost = parse(env('SUPABASE_URL'))?.host || '';
  const segment = value => /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(String(value || '')) ? String(value) : '{id}';
  const path = parsed ? parsed.pathname : '';
  let provider = 'other', route = '{other}';
  if (parsed && supabaseHost && parsed.host === supabaseHost) {
    const rpc = /^\/rest\/v1\/rpc\/([^/]+)\/?$/.exec(path);
    const rest = /^\/rest\/v1\/([^/]+)/.exec(path);
    const storage = /^\/storage\/v1\/([^/]+)/.exec(path);
    if (rpc) { provider = 'supabase_rpc'; route = '/rest/v1/rpc/' + segment(rpc[1]); }
    else if (rest) { provider = 'supabase_rest'; route = '/rest/v1/' + segment(rest[1]); }
    else if (storage) { provider = 'supabase_storage'; route = '/storage/v1/' + segment(storage[1]); }
    else { provider = 'supabase'; route = '{supabase}'; }
  } else if (parsed) {
    const parts = path.split('/').filter(Boolean);
    provider = 'external';
    route = parts.length >= 2 ? '/' + segment(parts[0]) + '/' + segment(parts[1]) + (parts.length > 2 ? '/{id}' : '') : '{other}';
  }
  let data = error?.response?.data ?? error?.response?.body ?? error?.cause?.response?.data;
  if (typeof data === 'string' && data.length <= 16384) { try { data = JSON.parse(data); } catch { data = null; } }
  const providerCode = data && typeof data === 'object' && typeof data.code === 'string'
    && /^(?:PGRST\d{3}|[0-9A-Z]{5})$/.test(data.code) ? data.code : '';
  const status = Number(error?.response?.status || error?.response?.statusCode || error?.statusCode || error?.httpCode || 0);
  return {
    provider, operation: String(operation || 'http_request').slice(0, 60), method: String(method || '').toUpperCase().slice(0, 6),
    route, status: Number.isInteger(status) && status > 0 ? status : null, code: supabaseRaisedToken(error) || providerCode,
  };
}

async function httpJson(method, url, headers = {}, payload = null, options = {}) {
  const isGemini = /^https:\/\/generativelanguage\.googleapis\.com\//.test(String(url || ''));
  // A chave do Gemini é decidida só aqui: a do cliente do turno, ou a geral.
  const requestHeaders = isGemini ? { ...headers, 'x-goog-api-key': geminiApiKey() } : headers;
  if (isGemini) {
    const circuitError = checkGeminiCircuitBreaker();
    if (circuitError) throw circuitError;
  }
  const metadata = isGemini ? httpGeminiMetadata(url, payload, options) : { model: null, operation: options.operation || 'http_request' };
  const configuredAttempts = Number(env('GEMINI_RETRY_MAX_ATTEMPTS', '2'));
  const maxAttempts = isGemini && options.retry !== false
    ? Math.max(1, Math.min(Number.isFinite(configuredAttempts) ? configuredAttempts : 2, 3)) : 1;
  const totalBudgetMs = isGemini ? 12000 : 0;
  const startedAt = Date.now();
  let lastDiagnostic = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const callStartedAt = Date.now();
    let lease = null;
    try {
      if (isGemini) {
        const circuitError = checkGeminiCircuitBreaker(metadata.model);
        if (circuitError) throw circuitError;
        lease = await acquireGeminiConcurrencySlot({ model: metadata.model, estimatedTokens: estimateGeminiTokens(payload),
          requireDistributedRateControl: options.requireDistributedRateControl === true });
        if (metadata.operation === 'dialogue_audit' && options.retry === false
          && Date.now() - startedAt >= totalBudgetMs) throw new Error('GEMINI_RETRY_BUDGET_EXHAUSTED');
        markGeminiPhysicalUsage();
      }
      const response = await helpers.httpRequest({
        method,
        url,
        headers: requestHeaders,
        ...(payload === null ? {} : { body: payload }),
        json: true,
        timeout: isGemini ? Math.max(metadata.operation === 'dialogue_audit' && options.retry === false ? 1 : 1000,
          Math.min(15000, totalBudgetMs - (Date.now() - startedAt))) : 45000,
      });
      if (isGemini) {
        const completedLease = lease;
        await releaseGeminiConcurrencySlot(completedLease, 'success');
        recordGeminiSuccess(completedLease);
        recordGeminiUsage(metadata, response?.usageMetadata);
        lease = null;
      }
      return response;
    } catch (error) {
      if (!isGemini) {
        if (error && typeof error === 'object' && !error.noria_http) {
          try { error.noria_http = httpFailureDescriptor(url, method, error, metadata.operation); } catch { }
        }
        throw error;
      }
      lastDiagnostic = error?.diagnostic && typeof error.diagnostic === 'object'
        ? {
          ...error.diagnostic, model: error.diagnostic.model || metadata.model,
          operation: error.diagnostic.operation || metadata.operation,
          rate_control_mode: error.diagnostic.rate_control_mode || lease?.mode || 'none',
          duration_ms: Number(error.diagnostic.duration_ms || Date.now() - callStartedAt), attempts: attempt
        }
        : httpSafeDiagnostic(error, {
          ...metadata,
          duration_ms: Date.now() - callStartedAt,
          attempts: attempt, rate_control_mode: lease?.mode || 'none',
        });
      if (lease) {
        await releaseGeminiConcurrencySlot(lease, 'failure', lastDiagnostic);
        lease = null;
      }
      if (lastDiagnostic.category === 'rate_limit') {
        recordGeminiCircuitFailure(lastDiagnostic);
      }
      const elapsed = Date.now() - startedAt;
      if (lastDiagnostic.reason === 'local_circuit_breaker_active'
        || lastDiagnostic.category === 'circuit_breaker'
        || lastDiagnostic.category === 'internal_rate_limit'
        || lastDiagnostic.category === 'rate_control_unavailable'
        || !lastDiagnostic.retryable || attempt >= maxAttempts || elapsed >= totalBudgetMs) {
        const wrapped = new Error(lastDiagnostic.category === 'rate_limit' ? 'GEMINI_RATE_LIMIT'
          : lastDiagnostic.category === 'internal_rate_limit' ? 'GEMINI_INTERNAL_RATE_LIMIT'
            : lastDiagnostic.category === 'circuit_breaker' ? 'GEMINI_CIRCUIT_OPEN'
              : lastDiagnostic.category === 'rate_control_unavailable' ? 'GEMINI_RATE_CONTROL_UNAVAILABLE'
                : lastDiagnostic.category === 'local_backpressure' ? 'GEMINI_CONCURRENCY_BUSY'
                  : lastDiagnostic.category === 'billing' ? 'GEMINI_CREDITS_DEPLETED'
                    : lastDiagnostic.category === 'authentication' ? 'GEMINI_AUTHENTICATION_FAILED'
                    : lastDiagnostic.category === 'permission' ? 'GEMINI_PERMISSION_DENIED'
                      : lastDiagnostic.category === 'model_unavailable' ? 'GEMINI_MODEL_UNAVAILABLE'
                        : lastDiagnostic.category === 'invalid_request_or_schema' ? 'GEMINI_INVALID_REQUEST'
                          : lastDiagnostic.category === 'upstream_server' ? 'GEMINI_UPSTREAM_UNAVAILABLE'
                            : lastDiagnostic.category === 'network_or_timeout' ? 'GEMINI_NETWORK_OR_TIMEOUT'
                              : 'HTTP_REQUEST_FAILED');
        wrapped.diagnostic = lastDiagnostic;
        throw wrapped;
      }
      const baseDelay = Math.min(250 * (2 ** (attempt - 1)), 2000);
      const jitter = Math.floor(Math.random() * Math.max(50, Math.floor(baseDelay * 0.25)));
      const requestedDelay = lastDiagnostic.retry_after_ms === null ? baseDelay + jitter : lastDiagnostic.retry_after_ms;
      const remaining = totalBudgetMs - elapsed;
      if (requestedDelay > remaining) {
        const wrapped = new Error(lastDiagnostic.category === 'rate_limit' ? 'GEMINI_RATE_LIMIT' : 'GEMINI_RETRY_BUDGET_EXHAUSTED');
        wrapped.diagnostic = lastDiagnostic;
        throw wrapped;
      }
      await new Promise(resolve => setTimeout(resolve, requestedDelay));
    }
  }
  const wrapped = new Error('HTTP_REQUEST_FAILED');
  wrapped.diagnostic = lastDiagnostic;
  throw wrapped;
}

function mediaError(message, code = 'media_processing_error') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function tenantEnvSuffix(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '_');
}

// Chave do Gemini do cliente do turno: GEMINI_API_KEY_<CLIENTE> no ambiente do n8n (ex.: GEMINI_API_KEY_ARTE_BRONZE),
// senão a GEMINI_API_KEY geral. A chave nunca vem do banco.
function geminiApiKey() {
  const suffix = tenantEnvSuffix(tenantSlug);
  return (suffix && env('GEMINI_API_KEY_' + suffix)) || env('GEMINI_API_KEY');
}
