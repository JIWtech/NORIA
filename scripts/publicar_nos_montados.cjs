'use strict';
// Publicação autorizada dos nós montados por montar_correcao_sobre_publicado.cjs (mesmo plano.json, na ordem do arquivo).
// Uso: node scripts/publicar_nos_montados.cjs <check|apply|rollback-check|rollback> <plano.json> <pasta dos nós montados>
// Travas: (1) o workflow ativo precisa ter a mesma versão e o mesmo código do arquivo "publicado" usado no merge; (2) só o jsCode
// do nó do plano muda; (3) todos são conferidos e copiados antes da primeira escrita; (4) depois de ativar, o código é conferido.
// rollback devolve o código anterior e só age se o que está no ar for o que este plano publicou.
// Backups e recibos: .local/deploy_backups do repositório principal, lidos por publish_exports_by_id.cjs.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const [modo, planoArquivo, pasta] = process.argv.slice(2);
if (!['check', 'apply', 'rollback-check', 'rollback'].includes(modo) || !planoArquivo || !pasta) throw new Error('uso: <check|apply|rollback-check|rollback> <plano.json> <pasta>');
const desfazer = modo.startsWith('rollback');
const soConferir = modo.endsWith('check');
const principal = path.dirname(path.resolve(execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim()));
const plano = JSON.parse(fs.readFileSync(planoArquivo, 'utf8'));

const normalizar = (texto) => String(texto || '').replace(/\r\n/g, '\n').trimEnd();
const sha = (texto) => crypto.createHash('sha256').update(normalizar(texto)).digest('hex');
function ordenar(valor) {
  if (Array.isArray(valor)) return valor.map(ordenar);
  if (valor && typeof valor === 'object') return Object.fromEntries(Object.keys(valor).sort().map((k) => [k, ordenar(valor[k])]));
  return valor;
}
const iguais = (a, b) => JSON.stringify(ordenar(a)) === JSON.stringify(ordenar(b));

const env = Object.fromEntries(fs.readFileSync(path.join(principal, '.env'), 'utf8').split(/\r?\n/)
  .filter((linha) => /^N8N_[A-Z0-9_]+=/.test(linha)).map((linha) => { const i = linha.indexOf('='); return [linha.slice(0, i), linha.slice(i + 1).replace(/^["']|["']$/g, '')]; }));
async function api(metodo, caminho, corpo) {
  const resposta = await fetch(env.N8N_BASE_URL.replace(/\/$/, '') + '/api/v1' + caminho, {
    method: metodo, headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}), signal: AbortSignal.timeout(60000),
  });
  if (!resposta.ok) throw new Error(metodo + ' ' + caminho + ' HTTP ' + resposta.status + ': ' + (await resposta.text()).slice(0, 400));
  return resposta.json();
}

async function preparar(item) {
  const bruto = JSON.parse(fs.readFileSync(item.publicado, 'utf8'));
  const baixado = bruto.workflow || bruto;
  const montado = fs.readFileSync(path.join(pasta, item.id + '.publicar.js'), 'utf8');
  const anterior = baixado.nodes.find((n) => n.name === item.no)?.parameters?.jsCode;
  if (typeof anterior !== 'string') throw new Error('NO_AUSENTE_NO_ARQUIVO: ' + item.no);
  const [de, para] = desfazer ? [montado, anterior] : [anterior, montado];
  const vivo = await api('GET', '/workflows/' + item.id);
  if (!vivo.active || vivo.versionId !== vivo.activeVersionId) throw new Error('INATIVO_OU_COM_RASCUNHO: ' + item.id);
  if (!desfazer && vivo.versionId !== baixado.versionId) throw new Error('VERSAO_MUDOU_DESDE_O_MERGE: ' + item.id + ' ativo ' + vivo.versionId);
  const no = vivo.nodes.find((n) => n.name === item.no);
  if (!no || sha(no.parameters?.jsCode) !== sha(de)) throw new Error('CODIGO_NO_AR_INESPERADO: ' + item.id + ' / ' + item.no);
  const nodes = vivo.nodes.map((n) => (n.id === no.id ? { ...n, parameters: { ...n.parameters, jsCode: para } } : n));
  return { item, vivo, no, de: sha(de), para: sha(para), corpo: { name: vivo.name, nodes, connections: vivo.connections, settings: vivo.settings } };
}

async function publicar({ item, vivo, no, de, para, corpo }, backups) {
  const agora = await api('GET', '/workflows/' + item.id);
  if (agora.versionId !== vivo.versionId || agora.activeVersionId !== vivo.activeVersionId) throw new Error('EDICAO_CONCORRENTE: ' + item.id);
  await api('PUT', '/workflows/' + item.id, corpo);
  let depois = await api('GET', '/workflows/' + item.id);
  if (!depois.active || depois.activeVersionId !== depois.versionId) {
    await api('POST', '/workflows/' + item.id + '/activate');
    depois = await api('GET', '/workflows/' + item.id);
  }
  if (!depois.active || depois.versionId !== depois.activeVersionId) throw new Error('NAO_ATIVOU: ' + item.id);
  if (!iguais(depois.connections, vivo.connections) || depois.nodes.length !== vivo.nodes.length) throw new Error('DESENHO_MUDOU: ' + item.id);
  for (const n of depois.nodes) {
    const esperado = n.id === no.id ? para : sha(vivo.nodes.find((v) => v.id === n.id)?.parameters?.jsCode);
    if (sha(n.parameters?.jsCode) !== esperado) throw new Error('CODIGO_NAO_CONFERE: ' + item.id + ' / ' + n.name);
  }
  console.log('NO AR E CONFERIDO: ' + depois.name + ' | ' + vivo.versionId + ' -> ' + depois.versionId);
  return { id: item.id, name: depois.name, previousVersion: vivo.versionId, version: depois.versionId, verifiedAt: new Date().toISOString(),
    backup: path.join(backups, item.id + '.json'), nodes: [{ nodeId: no.id, name: item.no, from: de, to: para }] };
}

(async () => {
  const preparados = [];
  for (const item of plano) preparados.push(await preparar(item));
  for (const p of preparados) console.log(p.item.id + ' | ' + p.vivo.name + ' | ' + p.vivo.versionId + ' | ' + p.item.no + ' | ' + p.de.slice(0, 12) + ' -> ' + p.para.slice(0, 12));
  if (soConferir) return;
  const backups = path.join(principal, '.local/deploy_backups', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(backups, { recursive: true });
  for (const p of preparados) fs.writeFileSync(path.join(backups, p.item.id + '.json'), JSON.stringify(p.vivo, null, 2), { mode: 0o600 });
  console.log('BACKUPS: ' + backups);
  const recibos = [];
  for (const p of preparados) {
    recibos.push(await publicar(p, backups));
    fs.writeFileSync(path.join(backups, 'receipts.json'), JSON.stringify(recibos, null, 2));
  }
})().catch((erro) => { console.error('ERRO: ' + erro.message); process.exitCode = 1; });
