// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Lê do motor: $env e $vars;
// setCurrentText reescreve rawText e normalized.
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
