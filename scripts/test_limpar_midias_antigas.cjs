'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { limiteDeRetencao, clienteStorage, limpar } = require('./limpar_midias_antigas.cjs');

const agora = new Date('2027-01-15T12:00:00Z');
const arquivo = (name, created_at, mimetype, size = 1048576) => ({ id: name, name, created_at, metadata: { mimetype, size } });
const antiga = '2026-10-14T00:00:00Z';

function storageFalso() {
  const pastas = {
    '': [{ id: null, name: 'loja_a' }, { id: null, name: 'loja_b' }],
    loja_a: [{ id: null, name: 'whatsapp' }],
    loja_b: [{ id: null, name: 'whatsapp' }],
    'loja_a/whatsapp': [{ id: null, name: 'contato1' }],
    'loja_b/whatsapp': [{ id: null, name: 'contato2' }],
    'loja_a/whatsapp/contato1': [
      arquivo('velha.jpg', antiga, 'image/jpeg'), arquivo('velho.ogg', antiga, 'audio/ogg'),
      arquivo('video.mp4', antiga, 'video/mp4'), arquivo('recibo.pdf', antiga, 'application/pdf'),
      arquivo('limite.jpg', '2026-10-15T12:00:00Z', 'image/jpeg'), arquivo('nova.jpg', '2027-01-01T00:00:00Z', 'image/jpeg'),
      arquivo('sem_data.jpg', null, 'image/jpeg'), { id: 'x', name: 'sem_tipo', created_at: antiga, metadata: null }],
    'loja_b/whatsapp/contato2': [arquivo('velha.jpg', antiga, 'image/jpeg')],
  };
  const apagados = [];
  return { apagados, listar: async prefixo => pastas[prefixo] || [],
    apagar: async caminhos => { apagados.push(...caminhos); return caminhos.map(name => ({ name })); } };
}

const vencidos = ['loja_a/whatsapp/contato1/velha.jpg', 'loja_a/whatsapp/contato1/velho.ogg', 'loja_b/whatsapp/contato2/velha.jpg'];

test('o limite volta três meses de calendário, inclusive em mês mais curto', () => {
  assert.equal(limiteDeRetencao(agora).toISOString(), '2026-10-15T12:00:00.000Z');
  assert.equal(limiteDeRetencao(new Date('2027-05-31T00:00:00Z')).toISOString(), '2027-02-28T00:00:00.000Z');
});

test('por padrão só confere e resume por cliente', async () => {
  const storage = storageFalso();
  const resultado = await limpar({ storage, agora });
  assert.equal(resultado.total, 3);
  assert.deepEqual(resultado.clientes, { loja_a: { arquivos: 2, bytes: 2097152 }, loja_b: { arquivos: 1, bytes: 1048576 } });
  assert.deepEqual(storage.apagados, []);
});

test('apagar exige autorização e o mesmo total da conferência', async () => {
  const storage = storageFalso();
  await assert.rejects(limpar({ storage, agora, apagar: true, esperado: 3 }), /NORIA_CLEANUP_AUTHORIZED/);
  await assert.rejects(limpar({ storage, agora, apagar: true, autorizado: true }), /--esperado/);
  await assert.rejects(limpar({ storage, agora, apagar: true, autorizado: true, esperado: 2 }), /TOTAL_DIFERENTE/);
  assert.deepEqual(storage.apagados, []);
});

test('apaga só fotos e áudios vencidos; vídeo, documento, recente e sem prova ficam', async () => {
  const storage = storageFalso();
  const resultado = await limpar({ storage, agora, apagar: true, autorizado: true, esperado: 3 });
  assert.equal(resultado.apagados, 3);
  assert.deepEqual(storage.apagados, vencidos);
});

test('a listagem percorre todas as páginas e a exclusão fica no bucket das conversas', async () => {
  const chamadas = [];
  const buscar = async (url, { method, body }) => {
    const corpo = JSON.parse(body);
    chamadas.push({ url, method, corpo });
    const itens = method === 'DELETE' ? [] : Array.from({ length: corpo.offset ? 1 : 1000 }, (_, i) => ({ id: i, name: String(i) }));
    return { ok: true, json: async () => itens };
  };
  const storage = clienteStorage({ url: 'https://db.test/', chave: 'falsa', buscar });
  assert.equal((await storage.listar('loja_a')).length, 1001);
  await storage.apagar(['loja_a/x.jpg']);
  assert.deepEqual(chamadas.at(-1), { url: 'https://db.test/storage/v1/object/channel-media', method: 'DELETE', corpo: { prefixes: ['loja_a/x.jpg'] } });
});

test('erro do Storage interrompe a limpeza', async () => {
  const storage = clienteStorage({ url: 'https://db.test', chave: 'falsa', buscar: async () => ({ ok: false, status: 500 }) });
  await assert.rejects(limpar({ storage, agora }), /STORAGE_POST_500/);
});
