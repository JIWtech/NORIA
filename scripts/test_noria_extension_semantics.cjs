const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const ts = require(root + '/app/node_modules/typescript');
const source = fs.readFileSync(root + '/n8n/sources/genesis_extension.js', 'utf8');
const ast = ts.createSourceFile('extension.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const code = ast.statements.filter(ts.isFunctionDeclaration).map(n => n.getText(ast)).join('\n');
const inventory = [
  { id: 'ninja', model: 'Ninja 650', brand: 'Kawasaki', category: 'motorcycle', status: 'announced', offerable: true, observations: 'Sem histórico de leilão' },
  { id: 'versa', model: 'Versa', brand: 'Nissan', category: 'car', status: 'announced', offerable: true },
  { id: 'unknown', model: 'Modelo novo', status: 'announced', offerable: true },
];
function harness() { const c = {}; vm.createContext(c); vm.runInContext(code, c); return c; }
const semantic = intent => ({ valid: true, auction: { intent, evidence_ids: ['inbound-1'], product_id: 'ninja' } });
const auction = (intent, { text = '', product = null } = {}) => harness().evaluateAuctionHandoff(text, {}, inventory, product, intent);
test('metadata oficial classifica moto nova e desconhecida não é carro', () => {
  const c = harness(); assert.equal(c.isMotorcycle(inventory[0]), true); assert.equal(c.isMotorcycle(inventory[2]), null);
  assert.deepEqual(Array.from(c.filterOfferableCatalog(inventory, 'cars'), x => x.id), ['versa']);
  assert.equal(c.filterOfferableCatalog(inventory, 'all').length, 3);
});
test('snapshot preserva categoria oficial e desconhecida sem adivinhar pelo modelo', () => {
  const rows = harness().parseSupabaseInventoryRows(inventory.map((p, i) => ({...p, vehicle_id:p.id, brand:p.brand || 'Marca', model_year:2024, price_cents:100000})));
  assert.deepEqual(Array.from(rows, p => p.category), ['motorcycle', 'car', 'unknown']);
});
test('política de leilão não vira oferta nem encaminhamento', () => {
  const result = auction(semantic('policy_inquiry'), { text: 'Vocês compram carro de leilão?' });
  assert.equal(result.required, false); assert.equal(result.intent, 'policy_inquiry'); assert.equal(result.message, null);
});
test('oferta concreta validada segue regra de negócio sem mensagem fixa', () => {
  const result = auction(semantic('customer_vehicle_offer'), { text: 'Quero vender meu carro de leilão' });
  assert.equal(result.required, true); assert.equal(result.reason, 'auction_vehicle_purchase'); assert.equal(result.message, null);
});
test('palavras leilão e sinistro sem semântica não decidem transferência', () => {
  for (const text of ['leilão', 'sinistro', 'meu carro de leilão']) assert.equal(auction(null, { text }).required, false);
});
test('observação negativa permanece literal e nunca confirma leilão positivo', () => {
  const result = auction(semantic('inventory_history'));
  assert.equal(result.required, false); assert.equal(result.message, null);
  assert.equal(result.inventory_history.documented, false); assert.equal(result.inventory_history.auction_history, null);
  assert.equal(result.inventory_history.observation, 'Sem histórico de leilão');
});
test('interesse em produto removido não transfere nem usa cópia obsoleta', () => {
  const result = auction({ valid: true, auction: { intent: 'inventory_interest', product_id: 'removed', evidence_ids: ['inbound-1'] } }, { product: { id: 'removed', auction_history: true } });
  assert.equal(result.required, false); assert.equal(result.vehicle, null);
});
test('intenção inválida ou sem evidência não habilita handoff', () => {
  for (const s of [{...semantic('customer_vehicle_offer'),valid:false},{valid:true,auction:{intent:'customer_vehicle_offer',evidence_ids:[]}}]) {
    assert.equal(auction(s).required, false);
  }
});
test('financiamento é ativado só pela semântica validada', () => {
  const c = harness(), s = {valid:true,primary_intent:'financing',secondary_intents:[]};
  assert.equal(c.isFinancingQuestion(s), true);
  assert.equal(c.isFinancingQuestion({...s,primary_intent:'purchase',secondary_intents:['financing']}), true);
  for (const invalid of [null, 'Quero saber sobre financiamento.', {...s,valid:false}, {...s,primary_intent:'trade_in'}]) assert.equal(c.isFinancingQuestion(invalid), false);
});
test('operação permanece isolada ao tenant Gênesis', async () => {
  const result = await harness().executeBusinessOperation('vehicle.trade_in', { tenant_slug: 'royal_4x4', semantic_intent: semantic('customer_vehicle_offer') });
  assert.equal(result.status,'error'); assert.equal(result.error,'CROSS_TENANT_OPERATION_DISALLOWED');
});
test('fonte completa continua sintaticamente válida no runtime n8n', () => {
  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor; assert.doesNotThrow(() => new AsyncFunction('$json','$env',source));
});
