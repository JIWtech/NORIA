'use strict';
// Publicação pontual autorizada: verifica HEAD/versão ativa, altera só jsCode e preserva configuração live.
// node scripts/publish_noria_scoped.cjs <check|apply> <spec.json>
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { normalize, equal, prepararPatch, exigirAutorizacao } = require('./lib/publicacao_n8n.cjs');
const root = path.resolve(__dirname, '..');
const [mode = 'check', specPath] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z0-9_]+=/.test(line)).map(line => {
    const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1).replace(/^["']|["']$/g, '')];
  }));
async function api(method, endpoint, body) {
  const response = await fetch(env.N8N_BASE_URL.replace(/\/$/, '') + '/api/v1' + endpoint, {
    method, headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error(method + ' ' + endpoint + ' HTTP ' + response.status + ': ' + (await response.text()).slice(0, 500));
  return response.json();
}
async function prepare(spec) {
  const local = JSON.parse(fs.readFileSync(path.resolve(root, spec.file), 'utf8'));
  const head = JSON.parse(execFileSync('git', ['show', 'HEAD:' + spec.file], { cwd: root, encoding: 'utf8', maxBuffer: 8e6 }));
  const before = await api('GET', '/workflows/' + spec.id);
  const { changes, body } = prepararPatch({
    base: head,
    local,
    live: before,
    onlyNodes: spec.onlyNodes,
    expectedVersion: spec.expectedVersion ?? null,
    expectedNodeHashes: spec.expectedNodeHashes,
    workflowId: spec.id,
  });
  return { spec, before, changes, body };
}
(async () => {
  if (!['check', 'apply'].includes(mode) || !specPath) throw Error('Usage: <check|apply> <spec.json>');
  if (mode === 'apply') {
    exigirAutorizacao();
    // A publicação nem consulta o plano de escrita se a regressão obrigatória falhar.
    execFileSync(process.execPath, [path.join(__dirname, 'validate_noria_release.cjs')], { cwd: root, stdio: 'inherit', timeout: 310000 });
  }
  const specs = JSON.parse(fs.readFileSync(path.resolve(root, specPath), 'utf8'));
  const prepared = [];
  for (const spec of specs) prepared.push(await prepare(spec));
  console.log(JSON.stringify(prepared.map(({ spec, before, changes }) => ({ id: spec.id, version: before.versionId,
    active: before.activeVersionId, changedNodes: changes.map(({ code, ...rest }) => rest) })), null, 2));
  if (mode === 'check') return;
  const backupRoot = path.join(root, '.local', 'deploy_backups', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(backupRoot, { recursive: true });
  for (const item of prepared) fs.writeFileSync(path.join(backupRoot, item.spec.id + '.json'), JSON.stringify(item.before), { mode: 0o600 });
  console.log('BACKUPS: ' + backupRoot);
  const receipts = [];
  for (const { spec, before, body, changes } of prepared) {
    const fresh = await api('GET', '/workflows/' + spec.id);
    if (fresh.versionId !== before.versionId || fresh.activeVersionId !== before.activeVersionId) throw Error('CONCURRENT_EDIT: ' + spec.id);
    await api('PUT', '/workflows/' + spec.id, body);
    let after = await api('GET', '/workflows/' + spec.id);
    if (after.activeVersionId !== after.versionId) {
      await api('POST', '/workflows/' + spec.id + '/activate');
      after = await api('GET', '/workflows/' + spec.id);
    }
    if (!after.active || after.versionId !== after.activeVersionId) throw Error('ACTIVE_VERSION_MISMATCH: ' + spec.id);
    const active = after.activeVersion?.nodes || after.nodes;
    if (!equal(after.connections, before.connections) || !equal(after.settings, before.settings)) throw Error('CONFIGURATION_CHANGED: ' + spec.id);
    for (const node of body.nodes) {
      const current = active.find(item => item.id === node.id);
      if (!current || !equal({ ...current, parameters: { ...current.parameters, jsCode: normalize(current.parameters?.jsCode) } },
        { ...node, parameters: { ...node.parameters, jsCode: normalize(node.parameters?.jsCode) } })) throw Error('ACTIVE_NODE_MISMATCH: ' + node.name);
    }
    const receipt = { id: spec.id, name: after.name, previousVersion: before.versionId, version: after.versionId,
      activeVersion: after.activeVersionId, verifiedAt: new Date().toISOString(), backup: path.join(backupRoot, spec.id + '.json'),
      nodes: changes.map(({ code, ...rest }) => rest) };
    receipts.push(receipt);
    fs.writeFileSync(path.join(backupRoot, 'receipts.json'), JSON.stringify(receipts, null, 2));
    console.log('VERIFIED: ' + JSON.stringify(receipt));
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
