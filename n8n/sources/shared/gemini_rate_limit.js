// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Reserva e liberação de chamadas ao Gemini (orçamento diário do tenant,
// controlador distribuído e circuito local). Lê do motor: helpers, turn, chatId e geminiTenantBudget; escreve
// geminiTenantUsageSnapshot; usa env.
function getSharedRuntimeState() {
  try {
    if (typeof $getWorkflowStaticData === 'function') {
      return $getWorkflowStaticData('global');
    }
  } catch (_) { }
  if (typeof globalThis !== 'undefined') {
    return globalThis.__NORIA_SHARED_RUNTIME__ || (globalThis.__NORIA_SHARED_RUNTIME__ = {});
  }
  return {};
}

function geminiRateConfig() {
  const scope = String(env('GEMINI_RATE_SCOPE', '') || '').trim();
  const maxRpm = Number(env('GEMINI_MAX_RPM', '0'));
  const maxTpm = Number(env('GEMINI_MAX_TPM', '0'));
  const maxRpd = Number(env('GEMINI_MAX_RPD', '0'));
  const required = String(env('GEMINI_RATE_CONTROL_REQUIRED', 'false')).toLowerCase() === 'true';
  const distributed = /^[a-zA-Z0-9._:-]{1,120}$/.test(scope)
    && [maxRpm, maxTpm, maxRpd].every(value => Number.isFinite(value) && value > 0);
  return { scope, maxRpm, maxTpm, maxRpd, required, distributed };
}

function estimateGeminiTokens(payload) {
  try {
    const chars = JSON.stringify(payload || {}).length;
    const output = Number(payload?.generationConfig?.maxOutputTokens || 512);
    return Math.max(1, Math.ceil(chars / 3.5) + Math.min(Math.max(output, 1), 8192));
  } catch (_) { return 1000; }
}

async function geminiRateRpc(name, body) {
  const base = String(env('SUPABASE_URL', '') || '').replace(/\/$/, '');
  const key = String(env('SUPABASE_SERVICE_ROLE_KEY', '') || '');
  if (!base || !key) throw new Error('GEMINI_RATE_CONTROL_DATABASE_UNAVAILABLE');
  return helpers.httpRequest({
    method: 'POST', url: base + '/rest/v1/rpc/' + name,
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body, json: true, timeout: 3000
  });
}

function geminiControlError(reason, retryAfterMs = null, model = null, mode = 'supabase_atomic') {
  const internalLimit = ['rpm_exceeded', 'tpm_exceeded', 'rpd_exceeded', 'tenant_daily_limit_exceeded'].includes(reason);
  const circuit = ['circuit_open', 'half_open_busy', 'probe_timeout_cooldown', 'local_half_open_busy'].includes(reason);
  const concurrency = reason === 'concurrency_busy';
  const error = new Error(internalLimit ? 'GEMINI_INTERNAL_RATE_LIMIT'
    : circuit ? 'GEMINI_CIRCUIT_OPEN'
      : concurrency ? 'GEMINI_CONCURRENCY_BUSY' : 'GEMINI_RATE_CONTROL_UNAVAILABLE');
  error.diagnostic = {
    category: internalLimit ? 'internal_rate_limit' : circuit ? 'circuit_breaker'
      : concurrency ? 'local_backpressure' : 'rate_control_unavailable',
    http_status: null, provider_status: null, provider_code: null, model,
    operation: 'rate_control', duration_ms: 0, attempts: 0, retryable: false,
    retry_after_ms: Number.isFinite(Number(retryAfterMs)) ? Number(retryAfterMs) : null,
    quota_metrics: [], reason, rate_control_mode: mode,
  };
  return error;
}

function checkGeminiCircuitBreaker(model = null) {
  const shared = getSharedRuntimeState();
  const openUntil = Number(shared.gemini_circuit_open_until || 0);
  const now = Date.now();
  if (openUntil > now) {
    const waitMs = openUntil - now;
    const error = new Error('GEMINI_RATE_LIMIT');
    error.diagnostic = {
      category: 'rate_limit',
      http_status: null,
      provider_status: null,
      provider_code: null,
      model,
      operation: 'circuit_breaker',
      duration_ms: 0,
      attempts: 0,
      retryable: false,
      retry_after_ms: waitMs,
      quota_metrics: shared.gemini_circuit_quota_metrics || [],
      reason: 'local_circuit_breaker_active',
      rate_control_mode: 'local_fallback'
    };
    return error;
  }
  if (openUntil > 0 && Number(shared.gemini_probe_until || 0) > now) {
    return geminiControlError('local_half_open_busy', Number(shared.gemini_probe_until) - now, model, 'local_fallback');
  }
  return null;
}

function recordGeminiCircuitFailure(diagnostic) {
  if (diagnostic?.category !== 'rate_limit') return;
  const shared = getSharedRuntimeState();
  const cooldownMs = Number(env('GEMINI_CIRCUIT_COOLDOWN_MS', '30000'));
  const waitMs = Math.max(1000, Number(diagnostic.retry_after_ms) || cooldownMs);
  shared.gemini_circuit_open_until = Date.now() + Math.min(waitMs, 300000);
  shared.gemini_probe_id = '';
  shared.gemini_probe_until = 0;
  if (Array.isArray(diagnostic.quota_metrics) && diagnostic.quota_metrics.length > 0) {
    shared.gemini_circuit_quota_metrics = diagnostic.quota_metrics;
  }
}

function recordGeminiSuccess(lease = null) {
  const shared = getSharedRuntimeState();
  if (lease?.is_probe && shared.gemini_probe_id === lease.lease_id) {
    shared.gemini_circuit_open_until = 0;
    shared.gemini_probe_id = '';
    shared.gemini_probe_until = 0;
  }
}

async function acquireGeminiConcurrencySlot(options = {}) {
  const config = geminiRateConfig();
  // Additional verification must never fall back to a per-worker semaphore.
  // Keep the legacy callers unchanged; use the existing atomic controller.
  const required = config.required || options.requireDistributedRateControl === true;
  const model = String(options.model || 'default');
  const leaseTtlMs = Math.max(20000, Math.min(Number(env('GEMINI_LEASE_TTL_MS', '30000')) || 30000, 120000));
  const probeCooldownMs = Math.max(1000, Math.min(Number(env('GEMINI_CIRCUIT_COOLDOWN_MS', '30000')) || 30000, 300000));
  const leaseId = String((turn?.token || chatId || 'call') + ':' + Date.now() + ':' + Math.random().toString(36).slice(2, 12));
  if (required && !config.distributed) {
    throw geminiControlError('distributed_controller_not_configured', null, model, 'unconfigured');
  }
  // Every Gemini attempt reserves the tenant's daily budget atomically in the
  // database. When the shared quota is configured, the same transaction also
  // runs the existing global controller (magia_gemini_acquire). Any failure or
  // missing tenant identity fails closed: no HTTP call without a reservation.
  const budget = geminiTenantBudget;
  if (!budget?.tenant_id || !Number.isFinite(budget.daily_limit)) {
    throw geminiControlError('tenant_budget_context_missing', null, model, 'tenant_budget');
  }
  let result;
  try {
    result = await geminiRateRpc('magia_gemini_reserve', {
      p_tenant_id: budget.tenant_id, p_daily_limit: budget.daily_limit, p_model: model, p_lease_id: leaseId,
      p_estimated_tokens: Math.max(1, Math.ceil(Number(options.estimatedTokens) || 1000)),
      ...(config.distributed ? {
        p_scope: config.scope,
        p_max_concurrent: Math.max(1, Math.min(Number(env('GEMINI_MAX_CONCURRENT_CALLS', '2')) || 2, 20)),
        p_max_rpm: config.maxRpm, p_max_tpm: config.maxTpm, p_max_rpd: config.maxRpd,
        p_lease_ttl_ms: leaseTtlMs, p_probe_cooldown_ms: probeCooldownMs,
      } : {}),
    });
  } catch (_) {
    throw geminiControlError(config.distributed ? 'distributed_controller_unavailable' : 'tenant_budget_unavailable', null, model,
      config.distributed ? 'supabase_atomic' : 'tenant_budget');
  }
  if (!result || typeof result !== 'object') {
    throw geminiControlError('tenant_budget_unavailable', null, model, config.distributed ? 'supabase_atomic' : 'tenant_budget');
  }
  if (Number.isFinite(Number(result.tenant_used))) {
    geminiTenantUsageSnapshot = { used: Number(result.tenant_used), limit: Number(result.tenant_limit) };
  }
  if (result.allowed !== true) {
    throw geminiControlError(String(result.reason || 'denied'), result.retry_after_ms, model,
      config.distributed ? 'supabase_atomic' : 'tenant_budget');
  }
  if (config.distributed) {
    return {
      mode: 'supabase_atomic', scope: config.scope, model, lease_id: leaseId,
      generation: Number(result.generation || 0), is_probe: result.is_probe === true, lease_ttl_ms: leaseTtlMs
    };
  }

  const shared = getSharedRuntimeState();
  const configuredMax = Number(env('GEMINI_MAX_CONCURRENT_CALLS', '2'));
  const maxConcurrent = Math.max(1, Math.min(Number.isFinite(configuredMax) ? configuredMax : 2, 20));
  const configuredWaitMs = Number(env('GEMINI_CONCURRENCY_WAIT_MS', '12000'));
  const maxWaitMs = Math.max(250, Math.min(Number.isFinite(configuredWaitMs) ? configuredWaitMs : 12000, 30000));
  const started = Date.now();
  while (Math.max(0, Number(shared.gemini_active_calls) || 0) >= maxConcurrent) {
    const circuitError = checkGeminiCircuitBreaker();
    if (circuitError) throw circuitError;
    if (Date.now() - started >= maxWaitMs) {
      const error = new Error('GEMINI_CONCURRENCY_BUSY');
      error.diagnostic = {
        category: 'local_backpressure',
        http_status: null,
        provider_status: null,
        provider_code: null,
        model: null,
        operation: 'concurrency_limiter',
        duration_ms: Date.now() - started,
        attempts: 0,
        retryable: false,
        retry_after_ms: null,
        quota_metrics: [],
        reason: 'concurrency_wait_exhausted'
      };
      throw error;
    }
    await new Promise(r => setTimeout(r, 40 + Math.floor(Math.random() * 30)));
  }
  let isProbe = false;
  if (Number(shared.gemini_circuit_open_until || 0) > 0
    && Number(shared.gemini_circuit_open_until) <= Date.now()) {
    if (Number(shared.gemini_probe_until || 0) > Date.now()) {
      throw geminiControlError('local_half_open_busy', Number(shared.gemini_probe_until) - Date.now(), model, 'local_fallback');
    }
    isProbe = true;
    shared.gemini_probe_id = leaseId;
    shared.gemini_probe_until = Date.now() + leaseTtlMs;
  }
  shared.gemini_active_calls = Math.max(0, Number(shared.gemini_active_calls) || 0) + 1;
  return {
    mode: config.distributed ? 'distributed_unavailable_local_fallback' : 'local_only_unconfigured', model,
    lease_id: leaseId, is_probe: isProbe, lease_ttl_ms: leaseTtlMs
  };
}

async function releaseGeminiConcurrencySlot(lease, outcome = 'released', diagnostic = null) {
  if (lease?.mode === 'supabase_atomic') {
    const mapped = outcome === 'success' ? 'success'
      : diagnostic?.category === 'rate_limit' ? 'rate_limit'
        : diagnostic?.category === 'upstream_server' ? 'upstream_server'
          : diagnostic?.category === 'network_or_timeout' ? 'network_or_timeout' : 'released';
    try {
      await geminiRateRpc('magia_gemini_release', {
        p_scope: lease.scope, p_model: lease.model,
        p_lease_id: lease.lease_id, p_outcome: mapped,
        p_cooldown_ms: Math.max(1000, Math.min(Number(diagnostic?.retry_after_ms) || Number(env('GEMINI_CIRCUIT_COOLDOWN_MS', '30000')) || 30000, 300000))
      });
    } catch (_) { }
    return;
  }
  const shared = getSharedRuntimeState();
  shared.gemini_active_calls = Math.max(0, (shared.gemini_active_calls || 1) - 1);
  if (lease?.is_probe && outcome !== 'success' && shared.gemini_probe_id === lease.lease_id) {
    const cooldownMs = Math.max(1000, Math.min(Number(diagnostic?.retry_after_ms)
      || Number(env('GEMINI_CIRCUIT_COOLDOWN_MS', '30000')) || 30000, 300000));
    shared.gemini_circuit_open_until = Date.now() + cooldownMs;
    shared.gemini_probe_id = '';
    shared.gemini_probe_until = 0;
  }
}
