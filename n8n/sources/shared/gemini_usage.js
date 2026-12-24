// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Cota diária do Gemini por tenant: limite configurado, portão de uso
// do turno, os marcadores legados (inertes) e o registro do consumo. Lê do motor: helpers e inputJson; usa settingsFor, env,
// geminiTenantUsageSnapshot e o módulo supabase_rest.
function tenantGeminiDailyLimit(settings = {}) {
  // Existing tenant contract: settings.gemini_daily_limit, default 500, <=0 = unlimited.
  const configuredLimit = Number(settings.gemini_daily_limit ?? 500);
  return Number.isFinite(configuredLimit) ? Math.trunc(configuredLimit) : 500;
}

function usageGate(context = {}) {
  const settings = settingsFor(context);
  const tenantAiMode = String(
    settings.ai_mode || ''
  ).toLowerCase();

  const hasTenantDisabledAi =
    settings.ai_enabled === false
    || String(settings.ai_enabled).toLowerCase() === 'false';

  const forceMock =
    tenantAiMode === 'mock'
    || hasTenantDisabledAi;

  const enabled =
    String(env('GEMINI_ENABLED', 'false')).toLowerCase() === 'true';

  // Chave do cliente do turno ou a geral (geminiApiKey, no módulo http_client).
  const hasKey = Boolean(geminiApiKey());

  // V4.5.2:
  // O limite passa a ser controlável pelo settings do tenant.
  // Como o ambiente atual não permite editar ENV, o padrão interno é 500.
  // Exemplo opcional no settings:
  // "gemini_daily_limit": 500
  const dailyLimit = tenantGeminiDailyLimit(settings);

  // 0 ou negativo = ilimitado
  const hasDailyLimit = dailyLimit > 0;

  // Advisory pre-check only: the last durable value returned by
  // magia_gemini_reserve in this execution. Enforcement is the atomic
  // reservation performed before every Gemini HTTP attempt.
  const usedToday = Number(geminiTenantUsageSnapshot?.used || 0);

  return {
    enabled,
    hasKey,
    dailyLimit,
    hasDailyLimit,
    usedToday,
    forceMock,
    allowed:
      !forceMock
      && enabled
      && hasKey
      && (
        !hasDailyLimit
        || usedToday < dailyLimit
      ),
  };
}

function markUsage() {
  // Legacy call sites are intentionally inert. Physical Gemini HTTP attempts,
  // including retries and truncation retries, are counted centrally by httpJson.
}

function markGeminiPhysicalUsage() {
  // Physical attempts are counted durably by magia_gemini_reserve during
  // acquisition; workflow static data is no longer a budget source.
}

// Consumo do Gemini nesta execução do nó, para o custo por tenant (ai_usage_by_model). Só números: nenhum texto da conversa.
const geminiUsageCalls = [];
function recordGeminiUsage(metadata = {}, usage = {}) {
  const input = Number(usage?.promptTokenCount);
  if (!(input > 0) || geminiUsageCalls.length >= 100) return;
  geminiUsageCalls.push({ model: metadata.model, operation: metadata.operation, input_tokens: input,
    cached_tokens: Number(usage.cachedContentTokenCount) || 0,
    // O raciocínio é cobrado como saída.
    output_tokens: (Number(usage.candidatesTokenCount) || 0) + (Number(usage.thoughtsTokenCount) || 0) });
}

// Grava uma vez, no fim do nó. Falha aqui (inclusive a migração ainda não aplicada) nunca afeta o atendimento.
async function flushGeminiUsage() {
  try {
    // No motor de salão, o adaptador vê todas as chamadas (revisor e checagens inclusive) e é ele quem conta.
    const calls = typeof helpers.takeGeminiUsage === 'function' ? helpers.takeGeminiUsage() : geminiUsageCalls.splice(0);
    if (!calls.length || !inputJson.tenant_id) return;
    await helpers.httpRequest({ method: 'POST', url: supabaseUrl('/rest/v1/rpc/magia_record_ai_usage'), headers: supabaseHeaders(),
      body: { p_tenant: inputJson.tenant_id, p_calls: calls }, json: true, timeout: 2500 });
  } catch (_) { /* o consumo é só medição */ }
}
