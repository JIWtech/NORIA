// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Diagnóstico de falhas HTTP a partir do erro: status, categoria,
// retry-after e métricas de cota. Sem estado.
function httpHeaderValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return String(headers.get(name) || headers.get(name.toLowerCase()) || '');
  const key = Object.keys(headers).find(item => item.toLowerCase() === name.toLowerCase());
  const value = key ? headers[key] : '';
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

function httpErrorHeaders(error) {
  const candidates = [error?.cause?.response?.headers, error?.response?.headers, error?.context?.headers,
  error?.error?.response?.headers, error?.headers, error?.cause?.headers];
  for (const headers of candidates) {
    if (!headers || typeof headers !== 'object') continue;
    if (typeof headers.get === 'function' || Object.keys(headers).length) return headers;
  }
  return {};
}

function httpProviderBody(error) {
  const candidates = [
    error?.response?.data,
    error?.response?.body,
    error?.cause?.response?.data,
    error?.cause?.response?.body,
    error?.cause?.data,
    error?.cause?.body,
    error?.context?.data,
    error?.context?.body,
    error?.body,
    error?.data,
    error?.error?.response?.data,
    error?.error?.response?.body,
    error?.error?.body,
  ];
  let fallback = null;
  const unwrap = raw => {
    if (!raw) return null;
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(raw)) return unwrap(raw.toString('utf8'));
    if (typeof raw === 'string') {
      const value = raw.trim();
      if (!value || value.length > 100000) return null;
      if (value.startsWith('{') || value.startsWith('[')) {
        try { return unwrap(JSON.parse(value)); } catch (_) { }
      }
      const match = value.match(/\{[\s\S]*"error"\s*:\s*\{[\s\S]*\}[\s\S]*\}/);
      if (match) { try { return unwrap(JSON.parse(match[0])); } catch (_) { } }
      return null;
    }
    if (Array.isArray(raw)) {
      for (const item of raw) { const parsed = unwrap(item); if (parsed?.error) return parsed; }
      return null;
    }
    if (typeof raw === 'object') {
      if (!Object.keys(raw).length) return null;
      if (raw.error && typeof raw.error === 'object') return raw;
      const nested = unwrap(raw.data) || unwrap(raw.body);
      if (nested?.error) return nested;
      return raw;
    }
    return null;
  };
  for (const raw of candidates) {
    const parsed = unwrap(raw);
    if (parsed?.error) return parsed;
    if (parsed && !fallback) fallback = parsed;
  }
  for (const text of [error?.description, error?.message, error?.cause?.message]) {
    if (typeof text === 'string') {
      const match = text.match(/\{[\s\S]*"error"[\s\S]*\}/);
      if (match) {
        try { const parsed = unwrap(JSON.parse(match[0])); if (parsed) return parsed; } catch (_) { }
      }
    }
  }
  return fallback || {};
}

function httpDurationMs(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const match = text.match(/^(\d+(?:\.\d+)?)(ms|s)?$/i);
  if (!match) return null;
  return Math.max(0, Math.ceil(Number(match[1]) * (match[2]?.toLowerCase() === 'ms' ? 1 : 1000)));
}

function httpRetryAfterMs(headers, details = [], now = Date.now()) {
  const value = httpHeaderValue(headers, 'retry-after').trim();
  if (value) {
    if (/^\d+(?:\.\d+)?$/.test(value)) return Math.max(0, Math.ceil(Number(value) * 1000));
    const at = Date.parse(value);
    if (Number.isFinite(at)) return Math.max(0, at - now);
  }
  for (const detail of Array.isArray(details) ? details : []) {
    const parsed = httpDurationMs(detail?.retryDelay ?? detail?.retry_delay ?? detail?.metadata?.retryDelay);
    if (parsed !== null) return parsed;
  }
  return null;
}

function httpSafeDiagnostic(error, metadata = {}) {
  const body = httpProviderBody(error);
  const providerError = body?.error && typeof body.error === 'object' ? body.error : {};
  const headers = httpErrorHeaders(error);
  const rawStatus = error?.statusCode ?? error?.status ?? error?.httpCode ?? error?.response?.statusCode
    ?? error?.response?.status ?? error?.cause?.response?.statusCode ?? error?.cause?.response?.status
    ?? error?.cause?.statusCode ?? error?.cause?.status ?? error?.context?.statusCode
    ?? providerError.code ?? null;
  let numericStatus = Number(rawStatus);
  if (!Number.isInteger(numericStatus) || numericStatus < 100 || numericStatus > 599) {
    const msgMatch = String(error?.message || '').match(/\b([1-5]\d\d)\b/);
    if (msgMatch) numericStatus = Number(msgMatch[1]);
  }
  const httpStatus = Number.isInteger(numericStatus) && numericStatus >= 100 && numericStatus <= 599 ? numericStatus : null;
  const providerCode = Number.isInteger(Number(providerError.code)) ? Number(providerError.code) : null;
  const providerStatus = /^[A-Z][A-Z0-9_]{1,80}$/.test(String(providerError.status || ''))
    ? String(providerError.status) : null;
  const networkCandidate = String(error?.code || error?.cause?.code || '').toUpperCase();
  const networkCode = /^(?:ETIMEDOUT|ESOCKETTIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ABORT_ERR)$/.test(networkCandidate)
    ? networkCandidate : null;
  const message = [error?.message, error?.description, providerError?.message].filter(Boolean).join(' ').toLowerCase();
  let category = 'unknown';
  if (httpStatus === 429 || providerStatus === 'RESOURCE_EXHAUSTED' || /quota|resource has been exhausted|too many requests/i.test(message)) category = 'rate_limit';
  else if (httpStatus === 402 || /prepayment credits|credits are depleted|insufficient (?:funds|credits)|payment required/i.test(message)) category = 'billing';
  else if (httpStatus === 401 || providerStatus === 'UNAUTHENTICATED') category = 'authentication';
  else if (httpStatus === 403 || providerStatus === 'PERMISSION_DENIED') category = /quota|billing|exceeded/i.test(message) ? 'rate_limit' : 'permission';
  else if (httpStatus === 404 || providerStatus === 'NOT_FOUND') category = 'model_unavailable';
  else if (httpStatus === 400 || providerStatus === 'INVALID_ARGUMENT') category = 'invalid_request_or_schema';
  else if (httpStatus && httpStatus >= 500) category = 'upstream_server';
  else if (networkCode || /timeout|timed out|socket hang up/.test(message)) category = 'network_or_timeout';

  const details = Array.isArray(providerError.details) ? providerError.details : [];
  const retryAfterMs = httpRetryAfterMs(headers, details);
  const requestId = httpHeaderValue(headers, 'x-goog-request-id') || httpHeaderValue(headers, 'x-request-id') || null;
  const quotaMetrics = [...new Set(details.flatMap(detail => {
    const violations = Array.isArray(detail?.violations) ? detail.violations : [];
    return [detail?.quotaMetric || detail?.quotaId || detail?.metadata?.quota_metric,
    ...violations.map(item => item?.quotaMetric || item?.quotaId || item?.subject)]
      .map(item => String(item || '').slice(0, 180)).filter(Boolean);
  }))].slice(0, 8);
  const metricsText = (quotaMetrics.join(' ') + ' ' + message).toLowerCase();
  const limitDimension = category !== 'rate_limit' ? null
    : /per_day|requests_per_day|rpd/.test(metricsText) ? 'rpd'
      : /token|tokens_per_minute|tpm/.test(metricsText) ? 'tpm'
        : /per_minute|requests_per_minute|rpm/.test(metricsText) ? 'rpm'
          : 'unspecified_quota';
  return {
    category,
    http_status: httpStatus,
    provider_code: providerCode,
    provider_status: providerStatus,
    network_code: networkCode,
    model: metadata.model || null,
    operation: metadata.operation || 'http_request',
    duration_ms: Number(metadata.duration_ms || 0),
    attempts: Number(metadata.attempts || 1),
    retryable: ['rate_limit', 'upstream_server', 'network_or_timeout'].includes(category)
      && !['rpd'].includes(limitDimension),
    retry_after_ms: retryAfterMs,
    provider_request_id: requestId ? String(requestId).slice(0, 180) : null,
    quota_metrics: quotaMetrics,
    ...(limitDimension ? { limit_dimension: limitDimension } : {}),
    ...(metadata.rate_control_mode ? { rate_control_mode: metadata.rate_control_mode } : {}),
  };
}
