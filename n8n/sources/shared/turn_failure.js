// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Usa httpSafeDiagnostic, também compartilhada.
// Diagnostic metadata only. Never persist upstream error bodies, exception messages,
// API tokens, request payloads, phone numbers or customer content.
function salesSafeFailureDiagnostics(error, phase) {
  const diagnostic = error?.diagnostic && typeof error.diagnostic === 'object'
    ? error.diagnostic : httpSafeDiagnostic(error, { operation: phase });
  return { ...diagnostic, phase, operation: diagnostic.operation || phase };
}

// A turn whose messages were ALL sent before the limit (settings.stale_message_max_age_hours, default 6) arrived late, e.g.
// delivered in bulk after a WhatsApp reconnect. An unknown send time is never stale: the customer is served.
function turnStaleMessages(messages = [], settings = {}, now = Date.now()) {
  const stamps = (Array.isArray(messages) ? messages : []).map(item => Number(item?.raw?.message_timestamp));
  if (!stamps.length || stamps.some(stamp => !Number.isFinite(stamp) || stamp <= 0)) return null;
  const configured = Number(settings?.stale_message_max_age_hours);
  const limitHours = Number.isFinite(configured) && configured > 0 ? configured : 6;
  const newest = Math.max(...stamps) * 1000;
  const ageHours = (now - newest) / 3600000;
  return ageHours > limitHours ? { newest_at: new Date(newest).toISOString(), age_hours: Math.round(ageHours * 10) / 10, limit_hours: limitHours } : null;
}

// Provider pressure before any send is transient for the turn: the queue retries it with the tenant's persisted
// backoff and an exhausted budget still ends in review. A daily quota does not recover within that budget.
function turnFailureIsTransient(diagnostic = {}) {
  if (diagnostic.limit_dimension === 'rpd' || ['rpd_exceeded', 'tenant_daily_limit_exceeded'].includes(diagnostic.reason)) return false;
  // The database did not answer the quota reservation. A missing configuration or tenant identity does not recover alone.
  if (diagnostic.category === 'rate_control_unavailable') {
    return ['distributed_controller_unavailable', 'tenant_budget_unavailable'].includes(diagnostic.reason);
  }
  return ['rate_limit', 'upstream_server', 'network_or_timeout', 'circuit_breaker', 'local_backpressure', 'internal_rate_limit']
    .includes(diagnostic.category);
}

// Devolve à fila o turno que falhou. Com o envio recusado pelo provedor, avisa a RPC, que então não o trata como incerto.
async function failClaimedTurn(failArgs, deliveryRejected, failure) {
  if (!deliveryRejected) return supabasePost('/rest/v1/rpc/magia_fail_turn', failArgs);
  try {
    return await supabasePost('/rest/v1/rpc/magia_fail_turn', { ...failArgs, p_delivery_rejected: true });
  } catch (rpcError) {
    // Migração turn_fail_provider_rejected_v1 ainda não aplicada: a RPC antiga mantém o turno em reconciliação (uncertain).
    if (!/PGRST202/.test(supabaseErrorText(rpcError) + ' ' + String(rpcError?.noria_http?.code || ''))) throw rpcError;
    failure.delivery_rejected_rpc = 'unsupported';
    return supabasePost('/rest/v1/rpc/magia_fail_turn', failArgs);
  }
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
