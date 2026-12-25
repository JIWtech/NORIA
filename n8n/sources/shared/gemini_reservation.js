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
