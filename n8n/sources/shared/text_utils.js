function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

// >>> text_variants
function sharedGenesisText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}
function sharedCompactText(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}
function sharedRetailText(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2').replace(/[^a-z0-9.]+/g, ' ').trim();
}
// <<< text_variants

function salesRedactPersonalData(value = '') {
  return String(value || '')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[documento informado]')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '[data pessoal informada]')
    .replace(/\b\d{2}[/ .\-]\d{2}[/ .\-]\d{4}\b/g, '[data pessoal informada]')
    .replace(/\b(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:19|20)\d{2}\b/g, '[data pessoal informada]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email informado]')
    .replace(/(?:\+?55\s*)?\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}\b/g, '[telefone informado]');
}

// Resposta vazia ou que termina no meio (abertura, vírgula, traço): sinal de geração cortada.
function hasSuspiciousEnding(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  return /(?:\(|\[|\{|:|,|;|\\|\*\*|-)\s*$/.test(text);
}
