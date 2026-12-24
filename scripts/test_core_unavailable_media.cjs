const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const source = fs.readFileSync(path.resolve(__dirname, '../n8n/sources/noria_core.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('function salesDialogueFactLedger(');
const end = source.indexOf('\n}\n', start) + 3;
assert.ok(start >= 0 && end > start, 'salesDialogueFactLedger não encontrado em noria_core.js');
const sandbox = vm.createContext({
  settingsFor: context => context.settings || {},
  salesFinancingPolicy: () => ({ requiredDocuments: [], requiredInformation: [] }),
  salesPhotoSendingFlags: () => true,
  salesUsableCatalogPhotos: () => [],
  salesCatalogRuntimeAudit: null,
  normalizeText: value => String(value || '').toLowerCase(),
});
vm.runInContext(source.slice(start, end), sandbox);

// O CORE só envia imagens de produto; não existe capacidade de enviar vídeo. É fato de plataforma, não intenção inferida
// de palavra do cliente, e chega a quem redige e a quem audita pela mesma ficha.
test('ficha oficial declara que vídeo do veículo não é enviável', () => {
  const ledger = sandbox.salesDialogueFactLedger({ settings: {} }, null, {}, {}, {}, []);
  assert.equal(ledger.official.policy.vehicle_video_sending, 'unavailable');
  const fact = ledger.facts.find(item => item.id === 'official.policy.vehicle_video_sending');
  assert.equal(fact?.value, 'unavailable');
});

test('redação e auditoria leem a mesma ficha', () => {
  assert.match(source, /const primaryFacts = salesDialogueFactLedger\(/);
  assert.match(source, /const auditLedger = salesDialogueFactLedger\(/);
});
