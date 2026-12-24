const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 1. Test salesAmount and zero deposit detection
const noriaCore = fs.readFileSync(path.join(__dirname, '../n8n/sources/noria_core.js'), 'utf8');

// Evaluate salesAmount and salesExplicitZeroDeposit in an isolated sandbox
const vm = require('node:vm');
const sandbox = {
  normalizeText: (str) => String(str || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s.,!?-]/g, ' ')
    .replace(/\s+/g, ' ').trim(),
  tenantSlug: 'wesley_automoveis'
};
vm.createContext(sandbox);

// Extract helper functions
vm.runInContext(`
  ${noriaCore.slice(noriaCore.indexOf('function salesAmount('), noriaCore.indexOf('function salesBirthDate('))}
  ${noriaCore.slice(noriaCore.indexOf('function salesExplicitZeroDeposit('), noriaCore.indexOf('function salesApplyDeterministicPaymentState('))}
`, sandbox);

console.log('Testing Fix 1: salesAmount zero down payment declarations...');
assert.equal(sandbox.salesAmount('sem entrada'), 0, 'sem entrada should be 0');
assert.equal(sandbox.salesAmount('zero de entrada'), 0, 'zero de entrada should be 0');
assert.equal(sandbox.salesAmount('vou fazer sem entrada'), 0, 'vou fazer sem entrada should be 0');
// Os caminhos que gravam a entrada consultam salesExplicitZeroDeposit antes do valor; é ela que reconhece "dar zero de entrada".
assert.equal(sandbox.salesExplicitZeroDeposit('dar zero de entrada'), true, 'dar zero de entrada should be an explicit zero');
assert.equal(sandbox.salesExplicitZeroDeposit('tem como dar zero de entrada?'), false, 'question should not be an explicit zero');
assert.equal(sandbox.salesAmount('10 mil'), 1000000, '10 mil should be 1000000 cents');
assert.equal(sandbox.salesAmount('tem como fazer sem entrada?'), null, 'question should not parse as amount');
assert.equal(sandbox.salesAmount('consegue sem entrada?'), null, 'question should not parse as amount');
console.log('✅ Fix 1 passed: salesAmount correctly parses zero down payment declarations and ignores questions.');

// 2 (leitura de valores na EXT) saiu: a entrada é lida só pelo CORE. 3. Test salesFinancingSummary with v1 and v2 rules
const { salesFinancingSummary } = require('../app/src/services/kanban/eventsToKanban.js');
console.log('Testing Fix 3: salesFinancingSummary supporting v1 and v2...');
const leadV1 = {
  state: {
    financing_qualification: {
      rule: 'deposit_30_and_financing_documents_v1',
      status: 'ready',
      deposit_cents: 3000000,
      minimum_deposit_cents: 2000000
    }
  }
};
const summaryV1 = salesFinancingSummary(leadV1, 'wesley_automoveis');
assert.ok(summaryV1.includes('Entrada e documentos recebidos'), 'Summary V1 must produce label');

const leadV2 = {
  state: {
    financing_qualification: {
      rule: 'deposit_and_financing_documents_v2',
      status: 'ready',
      deposit_cents: 3000000,
      minimum_deposit_cents: 2000000
    }
  }
};
const summaryV2 = salesFinancingSummary(leadV2, 'wesley_automoveis');
assert.ok(summaryV2.includes('Entrada e documentos recebidos'), 'Summary V2 must produce label');
console.log('✅ Fix 3 passed: salesFinancingSummary supports both v1 and v2 rules.');

// 4. Follow-up usa só a credencial do próprio tenant. A chave genérica saiu em 24/10 (ae3d02a) para não enviar por outro cliente.
console.log('Testing Fix 4: follow-up dispatch per-tenant credentials...');
const dispatchCode = fs.readFileSync(path.join(__dirname, '../n8n/code/whatsapp_follow_up_dispatch.js'), 'utf8');
for (const name of ['EVOLUTION_API_URL', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCE']) {
  assert.ok(dispatchCode.includes(`env('${name}_' + tenantSuffix)`), 'Should read the tenant ' + name);
  assert.ok(!dispatchCode.includes(`env('${name}')`), 'Should not fallback to the shared ' + name);
}
assert.ok(dispatchCode.includes('!channelMatchesInstance(channel, instance)'), 'Should refuse an instance outside the tenant channel');
console.log('✅ Fix 4 passed: follow-up dispatch only uses the tenant credentials.');

// 5. Test noria_core human requested & anti loop & financing stage
console.log('Testing Fix 5: noria_core human request & stage key fixes...');
assert.ok(noriaCore.includes("plan.semantic_intent?.primary_intent === 'human_handoff'"), 'salesSemanticPlanFromPrimary should check primary_intent');
assert.ok(noriaCore.includes("plan.semantic_intent.secondary_intents.includes('human_handoff')"), 'salesSemanticPlanFromPrimary should check secondary_intents');
// A etapa do financiamento é decidida pela EXT.
const genesisCode = fs.readFileSync(path.join(__dirname, '../n8n/sources/genesis_extension.js'), 'utf8');
assert.ok(genesisCode.includes("handoffReason === 'financing_review' ? ['financing', 'human']"), 'stage assignment should use the financing stage, then human');
assert.ok(noriaCore.includes("if (duplicateDecision.duplicate) reply = duplicateDecision.reply"), 'duplicateDecision should override reply');
console.log('✅ Fix 5 passed: noria_core human request, anti-loop, and financing stage key validated.');

// 6. Test SQL migration 028
console.log('Testing Fix 6: SQL migration 028 hot_lead_rule...');
const sql028 = fs.readFileSync(path.join(__dirname, '../supabase/migrations/028_sales_financing_qualification.sql'), 'utf8');
assert.ok(sql028.includes("'deposit_and_financing_documents_v2'"), 'SQL migration should accept v2 rule');
console.log('✅ Fix 6 passed: migration 028 accepts v2 rule.');

console.log('\n🎉 AUDITED INCONSISTENCIES AND FIXES VERIFIED!');
