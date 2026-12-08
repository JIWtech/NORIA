// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Lê do motor: timingMs, workflowStartedAtMs, $env e $vars;
// setCurrentText reescreve rawText e normalized.
function timingStart() {
  return Date.now();
}

function timingStop(label, startedAt) {
  const elapsed = Math.max(Date.now() - Number(startedAt || Date.now()), 0);
  timingMs[label] = Number(timingMs[label] || 0) + elapsed;
  return elapsed;
}

function timingSnapshot(extra = {}) {
  return {
    ...timingMs,
    ...extra,
    total_so_far: Math.max(Date.now() - workflowStartedAtMs, 0),
  };
}

function env(name, fallback = '') {
  let envValue = '';
  let varsValue = '';
  try {
    envValue = $env[name] || '';
  } catch (error) { }
  try {
    varsValue = $vars?.[name] || '';
  } catch (error) { }
  return envValue || varsValue || fallback;
}

function setCurrentText(value) {
  rawText = String(value || '').trim();
  normalized = rawText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
