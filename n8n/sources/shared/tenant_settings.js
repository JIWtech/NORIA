// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Funções puras sobre o contexto do tenant.
function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function settingsFor(context = {}) {
  return context.settings?.settings || {};
}

function tenantTimeZone(context = {}) {
  const settings = settingsFor(context);

  return String(
    context.settings?.timezone
    || settings.timezone
    || 'America/Sao_Paulo'
  ).trim() || 'America/Sao_Paulo';
}

function activePromptFor(context = {}) {
  const settings = settingsFor(context);
  return settings.system_prompt || context.promptVersion?.prompt || settings.prompt || settings.ai_prompt || '';
}
