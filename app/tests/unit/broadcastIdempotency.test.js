// O envio e a retomada são do servidor (scripts/test_broadcast_worker.cjs). Aqui, só o que o painel grava.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeIdempotencyKey } from '../../src/services/broadcasts/broadcastStateMachine.js';
import { createBroadcastOperations } from '../../src/services/broadcasts/broadcastOperations.js';

test('a chave é a mesma para o mesmo contato na mesma campanha, com ou sem o sufixo do WhatsApp', () => {
  assert.equal(computeIdempotencyKey('c1', '5511999990001@s.whatsapp.net'), computeIdempotencyKey('c1', '5511999990001'));
  assert.notEqual(computeIdempotencyKey('c1', '5511999990001'), computeIdempotencyKey('c2', '5511999990001'));
  assert.throws(() => computeIdempotencyKey('c1', ''), /obrigatórios/);
});

test('contato sem identificador fica fora da campanha, sem deixá-la criada pela metade', async () => {
  const inserted = [];
  const client = { from(table) {
    const query = { insert(rows) { inserted.push([table, rows]); return query; }, select() { return query; },
      single: async () => ({ data: { id: 'c1' }, error: null }), then(resolve) { resolve({ error: null }); } };
    return query;
  } };
  const ops = createBroadcastOperations({ getClient: () => client, loadTenant: async () => ({ id: 'tenant-1' }), currentUserId: async () => 'u1' });
  const campaign = await ops.createBroadcastCampaign('nubia', { name: 'Teste', messageText: 'Oi', channelType: 'whatsapp' },
    [{ id: 'a', externalConversationId: '' }, { id: 'b', externalConversationId: '5511999990001@s.whatsapp.net' }]);
  assert.equal(campaign.id, 'c1');
  assert.equal(inserted[0][1].total_recipients, 1);
  assert.deepEqual(inserted[1][1].map((row) => row.contact_id), ['b']);
  assert.equal(inserted[1][1][0].tenant_id, 'tenant-1');
});
