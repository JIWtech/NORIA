// 21/12/2026 (arte_bronze): o ingresso devolvia 502 para a RPC magia_attest_turn_ingress em dois casos que o provedor tratava como
// falha a repetir. (1) INGRESS_REPLAY_MISMATCH: o mesmo id de mensagem chegou com outro corpo; repetir nunca muda o resultado, e o
// provedor insistiu 10 vezes em 20 minutos. (2) statement timeout (HTTP 500): falha passageira do banco, também repetida 10 vezes.
// Agora o primeiro é recusa definitiva (200 com accepted:false, sem encaminhar e com o tipo do evento no log) e o segundo é
// repetido pelo próprio ingresso, de forma limitada, antes de responder.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createIngressServer, relayIngress, ingressRejectionCode } = require('./turn_queue_operational_bridge.cjs');

const jwt = 'x.' + Buffer.from(JSON.stringify({ role: 'authenticated', sub: 'p1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url') + '.y';
const providerToken = 'tokenCorretoDoIngressoComMaisDe32Caracteres';
const secret = 'segredo';
const cfg = {
  mode: 'ingress', tenantId: 't1', databaseUrl: 'https://db.test', publishableKey: 'k', timeoutMs: 1000, accessToken: jwt,
  sourceId: 's1', instance: 'arte_bronze', signingSecret: secret, forwardUrl: 'https://n8n.test/webhook', forwardToken: 'f',
  providerToken, maxBytes: 100000, attestRetryDelaysMs: [0, 0],
};
const envelope = { instance: 'arte_bronze', event: 'messages.upsert', data: { key: { id: 'M1', remoteJid: '5521999999999@s.whatsapp.net', fromMe: false }, messageType: 'imageMessage', message: { conversation: 'texto privado do cliente' } } };
const body = Buffer.from(JSON.stringify(envelope));
const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
const json = (status, value) => ({ ok: status < 400, status, json: async () => value, arrayBuffer: async () => new ArrayBuffer(0) });

// attests: respostas em sequência da RPC; o encaminhamento ao n8n responde 200.
function fakeFetch(attests) {
  const calls = { attest: 0, forward: 0 };
  const fn = async url => {
    if (String(url).includes('/rpc/magia_attest_turn_ingress')) {
      const next = attests[Math.min(calls.attest, attests.length - 1)]; calls.attest++;
      if (next instanceof Error) throw next;
      return next;
    }
    calls.forward++;
    return json(200, {});
  };
  return { fn, calls };
}
const attested = () => json(200, { attested: true, tenant_id: 't1' });
const mismatch = () => json(400, { code: 'P0001', message: 'INGRESS_REPLAY_MISMATCH' });

test('corpo diferente para o mesmo id é recusa definitiva: uma tentativa, nada encaminhado', async () => {
  const f = fakeFetch([mismatch()]);
  await assert.rejects(relayIngress(cfg, body, signature, f.fn), error => error.message === 'INGRESS_REPLAY_MISMATCH');
  assert.deepEqual(f.calls, { attest: 1, forward: 0 });
});

test('o servidor responde 200 com accepted:false na recusa definitiva e loga o tipo do evento sem conteúdo', async () => {
  const f = fakeFetch([mismatch()]);
  const lines = [];
  const server = createIngressServer(cfg, line => lines.push(line), f.fn);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/ingress', {
      method: 'POST', headers: { Authorization: 'Bearer ' + providerToken, 'Content-Type': 'application/json' }, body,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { accepted: false, reason: 'INGRESS_REPLAY_MISMATCH' });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  assert.equal(f.calls.forward, 0);
  assert.deepEqual(lines, ['INGRESS_REJECTED code=INGRESS_REPLAY_MISMATCH instance=arte_bronze event=messages.upsert type=imageMessage from_me=false']);
  assert.doesNotMatch(lines.join('\n'), /texto privado|5521999999999|M1/);
});

test('falha passageira do banco é repetida pelo ingresso e a mensagem segue', async () => {
  const f = fakeFetch([json(500, { message: 'canceling statement due to statement timeout' }), attested()]);
  const result = await relayIngress(cfg, body, signature, f.fn);
  assert.deepEqual(result, { accepted: true });
  assert.deepEqual(f.calls, { attest: 2, forward: 1 });
});

test('timeout de rede também é repetido', async () => {
  const f = fakeFetch([Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }), attested()]);
  assert.deepEqual(await relayIngress(cfg, body, signature, f.fn), { accepted: true });
  assert.equal(f.calls.attest, 2);
});

test('falha passageira que não passa é limitada a três tentativas e continua virando 502 para o provedor repetir', async () => {
  const f = fakeFetch([json(500, {})]);
  await assert.rejects(relayIngress(cfg, body, signature, f.fn), error => error.message === 'DATABASE_RPC_REJECTED');
  assert.deepEqual(f.calls, { attest: 3, forward: 0 });
  const lines = [];
  const server = createIngressServer(cfg, line => lines.push(line), fakeFetch([json(500, {})]).fn);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/ingress', {
      method: 'POST', headers: { Authorization: 'Bearer ' + providerToken, 'Content-Type': 'application/json' }, body,
    });
    assert.equal(response.status, 502);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  assert.deepEqual(lines, ['INGRESS_REJECTED code=DATABASE_RPC_REJECTED instance=arte_bronze']);
});

test('recusa de escopo do banco não é repetida', async () => {
  const f = fakeFetch([json(400, { message: 'INGRESS_SCOPE_MISMATCH' })]);
  await assert.rejects(relayIngress(cfg, body, signature, f.fn), error => error.message === 'DATABASE_RPC_REJECTED');
  assert.equal(f.calls.attest, 1);
});

test('os códigos novos entram na lista de códigos fixos do log', () => {
  assert.equal(ingressRejectionCode(new Error('INGRESS_REPLAY_MISMATCH')), 'INGRESS_REPLAY_MISMATCH');
  assert.equal(ingressRejectionCode(new Error('DATABASE_RPC_UNAVAILABLE')), 'DATABASE_RPC_UNAVAILABLE');
});
