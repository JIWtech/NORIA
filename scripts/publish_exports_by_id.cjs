'use strict';
// Publicação autorizada dos exports locais (n8n/workflows/*.json, nomes por ID) no n8n.
// Uso: node scripts/publish_exports_by_id.cjs <check|apply> [--only=id1,id2] [--expect=id:versão,...] [--nodes=nome1,nome2]
// O apply só roda com NORIA_PUBLISH_AUTHORIZED=1.
// Travas: (1) backup completo de cada workflow publicado antes de qualquer escrita; (2) a versão ativa precisa ser igual ao
// export de referência anterior às correções (nada mudou no n8n desde então); (3) só jsCode muda — nós, conexões e settings
// do n8n são preservados e precisam coincidir com o export local; (4) depois do PUT, ativa e confere byte a byte.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { exigirAutorizacao } = require('./lib/publicacao_n8n.cjs');

const root = path.resolve(__dirname, '..');
const mode = process.argv[2] || 'check';
const WORKFLOWS_DIR = path.join(root, 'n8n/workflows');
// Referência: exports locais antes das correções desta rodada (conferidos contra o n8n ativo em 12/11/2026, após a publicação de 15:00 UTC).
const REFERENCE_DIR = path.join(WORKFLOWS_DIR, 'backup_pre_ondas_2026-11-12');
// A publicação de 05:51 UTC já avançou quatro workflows além do backup acima.
// Seus recibos são a referência imutável para esta publicação seguinte.
// Recibos de cada publicação anterior, do mais antigo ao mais recente: o último recibo de cada workflow é a versão esperada.
// Ordena pela hora da conferência (verifiedAt), não pelo nome da pasta: pastas com prefixo (fotos-, salon-...)
// ficavam depois das datadas na ordem alfabética e escondiam publicações mais novas.
const RECEIPTS_DIR = path.join(root, '.local/deploy_backups');
// Sem recibos nem export de referência (pastas locais perdidas em 27/11/2026), a versão esperada vem do registro da última
// publicação: --expect=<id>:<início da versão>,... (ao menos 8 caracteres). Os recibos desta publicação refazem a cadeia.
// O --expect também prevalece sobre os recibos daquele workflow: uma publicação feita fora do repositório (ex.: Arte Bronze
// v2.6 em 09/12, pelo pacote da Área de Trabalho) não deixa recibo aqui, e o último recibo local já não é a versão ativa.
const EXPECTED = Object.fromEntries((process.argv.find(arg => arg.startsWith('--expect=')) || '').slice(9).split(',').filter(Boolean).map(item => item.split(':')));
const ALL_RECEIPTS = (fs.existsSync(RECEIPTS_DIR) ? fs.readdirSync(RECEIPTS_DIR) : [])
  .map(dir => path.join(RECEIPTS_DIR, dir, 'receipts.json')).filter(file => fs.existsSync(file))
  .flatMap(file => JSON.parse(fs.readFileSync(file, 'utf8')))
  .sort((a, b) => String(a.verifiedAt || '').localeCompare(String(b.verifiedAt || '')));
const PRIOR_RECEIPTS = ALL_RECEIPTS.reduce((latest, receipt) => ({ ...latest, [receipt.id]: receipt }), {});
// Um recibo só lista os nós alterados naquela publicação. O hash esperado de cada nó vem do recibo mais recente
// que o contém; sem isso, um nó alterado numa publicação anterior seria comparado com a referência de 12/11.
const PRIOR_NODE_HASHES = ALL_RECEIPTS.reduce((acc, receipt) => {
  for (const node of receipt.nodes || []) acc[receipt.id + '/' + node.nodeId] = node.to;
  return acc;
}, {});
// Ordem: sub-workflows antes do roteador que os chama.
const ALL = ['6jSiEH2ugboYSack', 'vCDXJLqIBCZJRTVv', 'fXGorIlPbyf9Qtsp', 'sLxNG9o2falquchd', 'mlKNPv862H2g3Gap', 'yxdKP0PeskDMUFSo', 'dH6kDxJtiAIKjK0r', 's8PSiFqzw3mMfrjG', '3N5oN6sxtir9lFrA'];
// --only=id1,id2 restringe a publicação (os demais não são lidos nem tocados).
const only = (process.argv.find(arg => arg.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const ORDER = only.length ? ALL.filter(id => only.includes(id)) : ALL;
// --nodes=nome1,nome2 publica só o código desses nós. Os demais ficam como estão no n8n, mesmo que o export local tenha nós
// ou conexões de outra frente ainda não publicada; as conexões dos nós escolhidos precisam coincidir com as do export.
const SCOPED_NODES = (process.argv.find(arg => arg.startsWith('--nodes=')) || '').slice(8).split(',').map(name => name.trim()).filter(Boolean);

const normalize = text => String(text || '').replace(/\r\n/g, '\n').trimEnd();
const sha = text => crypto.createHash('sha256').update(normalize(text)).digest('hex');
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  return value;
}
const equal = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const withoutCode = node => ({ ...node, parameters: { ...node.parameters, jsCode: undefined } });
// Campos que o n8n acrescenta ou reordena e que não fazem parte do desenho do nó.
const shape = node => { const { webhookId, ...rest } = withoutCode(node); return rest; };
// Conexões que saem do nó e que chegam a ele.
const nodeConnections = (connections, name) => ({
  outgoing: connections[name] || {},
  incoming: Object.entries(connections).flatMap(([source, types]) => Object.entries(types)
    .flatMap(([type, groups]) => groups.flatMap((group, index) => (group || [])
      .filter(link => link.node === name).map(link => ({ source, type, index, link }))))),
});

const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z0-9_]+=/.test(line)).map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1).replace(/^["']|["']$/g, '')]; }));
async function api(method, endpoint, body) {
  const response = await fetch(env.N8N_BASE_URL.replace(/\/$/, '') + '/api/v1' + endpoint, {
    method, headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw Error(method + ' ' + endpoint + ' HTTP ' + response.status + ': ' + (await response.text()).slice(0, 400));
  return response.json();
}
const fileFor = (dir, id) => { const f = fs.readdirSync(dir).find(name => name.endsWith('--' + id + '.json')); return f ? path.join(dir, f) : null; };

async function prepare(id) {
  const local = JSON.parse(fs.readFileSync(fileFor(WORKFLOWS_DIR, id), 'utf8'));
  const referencePath = fs.existsSync(REFERENCE_DIR) ? fileFor(REFERENCE_DIR, id) : null;
  const reference = referencePath ? JSON.parse(fs.readFileSync(referencePath, 'utf8')) : null;
  const live = await api('GET', '/workflows/' + id);
  const expected = String(EXPECTED[id] || '');
  const previousReceipt = expected ? null : PRIOR_RECEIPTS[id];
  // A versão ativa precisa ser conhecida: pelo --expect, pelo recibo ou pelo código igual ao do export de referência.
  if (expected && (expected.length < 8 || !live.versionId.startsWith(expected))) throw Error('EXPECTED_VERSION_DRIFT: ' + id + ' ativo ' + live.versionId);
  const pinned = Boolean(previousReceipt || expected);
  if (!pinned && !reference) throw Error('SEM_REFERENCIA (informe --expect=<id>:<versão do último registro>): ' + id);
  if (!live.active || live.versionId !== live.activeVersionId) throw Error('VERSION_GUARD (inativo ou rascunho diferente do ativo): ' + id);
  if (previousReceipt && live.versionId !== previousReceipt.version) throw Error('PREVIOUS_PUBLICATION_VERSION_DRIFT: ' + id);
  if (!SCOPED_NODES.length) {
    if (!equal(live.connections, local.connections)) throw Error('CONNECTIONS_DIFFER (export local x n8n): ' + id);
    if (live.nodes.length !== local.nodes.length) throw Error('NODE_COUNT_DIFFERS: ' + id);
  }
  for (const name of SCOPED_NODES) {
    if (!live.nodes.some(node => node.name === name) || !local.nodes.some(node => node.name === name)) throw Error('SCOPED_NODE_MISSING: ' + id + ' / ' + name);
    if (!equal(nodeConnections(live.connections, name), nodeConnections(local.connections, name))) throw Error('SCOPED_NODE_CONNECTIONS_DIFFER: ' + id + ' / ' + name);
  }
  const changes = [];
  for (const node of live.nodes) {
    if (SCOPED_NODES.length && !SCOPED_NODES.includes(node.name)) continue;
    const mine = local.nodes.find(item => item.id === node.id);
    const ref = reference?.nodes.find(item => item.id === node.id);
    const receiptHash = previousReceipt ? PRIOR_NODE_HASHES[id + '/' + node.id] : null;
    // Nós criados depois da referência de 12/11 (ex.: cadeia retail publicada por publish_retail_chain.cjs) são aceitos
    // quando a versão ativa está fixada (recibo ou --expect); o hash esperado, quando existe, continua conferido.
    if (!mine || (!ref && !pinned)) throw Error('NODE_ID_DRIFT: ' + id + ' / ' + node.name);
    if (!equal(shape(node), shape(mine))) throw Error('NODE_SHAPE_DIFFERS (só jsCode pode mudar): ' + id + ' / ' + node.name);
    if (typeof node.parameters?.jsCode !== 'string') continue;
    const previousHash = receiptHash || (ref ? sha(ref.parameters.jsCode) : null);
    if (previousHash && sha(node.parameters.jsCode) !== previousHash) throw Error('LIVE_CODE_DRIFT (n8n mudou desde o export): ' + id + ' / ' + node.name);
    if (sha(node.parameters.jsCode) !== sha(mine.parameters.jsCode)) {
      changes.push({ nodeId: node.id, name: node.name, code: mine.parameters.jsCode, from: sha(node.parameters.jsCode), to: sha(mine.parameters.jsCode) });
    }
  }
  const nodes = live.nodes.map(node => { const c = changes.find(item => item.nodeId === node.id); return c ? { ...node, parameters: { ...node.parameters, jsCode: c.code } } : node; });
  return { id, live, changes, body: { name: live.name, nodes, connections: live.connections, settings: live.settings } };
}

(async () => {
  if (!['check', 'apply'].includes(mode)) throw Error('Uso: <check|apply>');
  if (mode === 'apply') exigirAutorizacao();
  const backupRoot = path.join(root, '.local', 'deploy_backups', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(backupRoot, { recursive: true });
  const prepared = [];
  for (const id of ORDER) {
    const item = await prepare(id);
    fs.writeFileSync(path.join(backupRoot, id + '.json'), JSON.stringify(item.live, null, 2), { mode: 0o600 });
    prepared.push(item);
  }
  console.log('BACKUPS: ' + backupRoot);
  for (const { id, live, changes } of prepared) {
    console.log(id, live.name, 'versão', live.versionId, changes.length ? 'muda: ' + changes.map(c => c.name).join(', ') : 'sem mudança');
  }
  if (mode === 'check') return;
  const receipts = [];
  for (const { id, live, changes, body } of prepared) {
    if (!changes.length) continue;
    const fresh = await api('GET', '/workflows/' + id);
    if (fresh.versionId !== live.versionId || fresh.activeVersionId !== live.activeVersionId) throw Error('CONCURRENT_EDIT: ' + id);
    await api('PUT', '/workflows/' + id, body);
    let after = await api('GET', '/workflows/' + id);
    if (after.activeVersionId !== after.versionId) { await api('POST', '/workflows/' + id + '/activate'); after = await api('GET', '/workflows/' + id); }
    if (!after.active || after.versionId !== after.activeVersionId) throw Error('ACTIVE_VERSION_MISMATCH: ' + id);
    if (!equal(after.connections, live.connections)) throw Error('CONNECTIONS_CHANGED: ' + id);
    const active = after.activeVersion?.nodes || after.nodes;
    for (const c of changes) {
      const node = active.find(item => item.id === c.nodeId);
      if (!node || sha(node.parameters?.jsCode) !== c.to) throw Error('ACTIVE_CODE_MISMATCH: ' + id + ' / ' + c.name);
    }
    const receipt = { id, name: after.name, previousVersion: live.versionId, version: after.versionId, verifiedAt: new Date().toISOString(),
      backup: path.join(backupRoot, id + '.json'), nodes: changes.map(({ code, ...rest }) => rest) };
    receipts.push(receipt);
    fs.writeFileSync(path.join(backupRoot, 'receipts.json'), JSON.stringify(receipts, null, 2));
    console.log('PUBLICADO E CONFERIDO: ' + id + ' ' + after.name + ' ' + live.versionId + ' -> ' + after.versionId);
  }
})().catch(error => { console.error('ERRO: ' + error.message); process.exitCode = 1; });
