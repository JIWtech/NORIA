// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Cota diária do Gemini por tenant: limite configurado, portão de uso
// do turno e os marcadores legados (inertes). Usa settingsFor, env e geminiTenantUsageSnapshot.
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

  const hasKey = Boolean(env('GEMINI_API_KEY'));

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
