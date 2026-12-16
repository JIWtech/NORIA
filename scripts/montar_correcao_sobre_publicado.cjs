'use strict';
// Monta o código a publicar levando SÓ a correção desta branch para cima do que está no ar (merge de três vias por nó).
// Serve quando o dev tem mudanças ainda não publicadas que não fazem parte da correção.
// Uso: node scripts/montar_correcao_sobre_publicado.cjs <plano.json> <pasta de saída>
// plano.json: [{ "id", "no", "publicado": "<workflow .json baixado>", "base": "<workflow .json do dev>", "novo": "<workflow .json da branch>" }]
// Conflito interrompe sem gravar o nó. Não acessa a rede.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const [planoArquivo, saida] = process.argv.slice(2);
if (!planoArquivo || !saida) throw new Error('uso: <plano.json> <pasta de saída>');
const normalizar = (texto) => String(texto || '').replace(/\r\n/g, '\n');
// Etiqueta de versão do motor: muda a cada build e conflitaria sempre. As três vias entram com a do publicado e o resultado
// recebe uma etiqueta própria, com o hash do código montado (mesma conta do gerador).
const ETIQUETA = /const coreBuildMetadata = \{[\s\S]*?\};/;
const ETIQUETA_VAZIA = 'const coreBuildMetadata = { revision: "", built_at: "", core_sha256: "", ext_sha256: "" };';
function etiquetar(codigo) {
  const atual = ETIQUETA.exec(codigo)?.[0];
  if (!atual) return codigo;
  const agora = new Date().toISOString();
  const hash = crypto.createHash('sha256').update(codigo.replace(ETIQUETA, ETIQUETA_VAZIA)).digest('hex');
  return codigo.replace(ETIQUETA, () => atual
    .replace(/(revision: '[^']*?)_\d{4}_\d{2}_\d{2}[^']*'/, (_, inicio) => inicio + '_' + agora.slice(0, 10).replace(/-/g, '_') + "_parcial'")
    .replace(/(built_at: ')[^']*'/, (_, inicio) => inicio + agora + "'")
    .replace(/(core_sha256: ')[^']*'/, (_, inicio) => inicio + hash + "'"));
}
function codigoDoNo(arquivo, no) {
  const workflow = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const achado = (workflow.workflow || workflow).nodes.find((n) => n.name === no);
  if (typeof achado?.parameters?.jsCode !== 'string') throw new Error('NO_SEM_CODIGO: ' + no + ' em ' + path.basename(arquivo));
  return normalizar(achado.parameters.jsCode);
}

fs.mkdirSync(saida, { recursive: true });
for (const item of JSON.parse(fs.readFileSync(planoArquivo, 'utf8'))) {
  const arquivos = {};
  const etiqueta = ETIQUETA.exec(codigoDoNo(item.publicado, item.no))?.[0];
  for (const parte of ['publicado', 'base', 'novo']) {
    arquivos[parte] = path.join(saida, item.id + '.' + parte + '.js');
    const codigo = codigoDoNo(item[parte], item.no);
    fs.writeFileSync(arquivos[parte], etiqueta ? codigo.replace(ETIQUETA, () => etiqueta) : codigo);
  }
  const merge = spawnSync('git', ['merge-file', '-p', '--diff3', arquivos.publicado, arquivos.base, arquivos.novo],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (merge.error) throw merge.error;
  for (const sufixo of ['.publicar.js', '.conflito.js']) fs.rmSync(path.join(saida, item.id + sufixo), { force: true });
  fs.writeFileSync(path.join(saida, item.id + (merge.status === 0 ? '.publicar.js' : '.conflito.js')),
    merge.status === 0 ? etiquetar(merge.stdout) : merge.stdout);
  console.log(item.id + ' | ' + item.no + ' | ' + (merge.status === 0 ? 'ok' : merge.status + ' conflito(s)'));
  if (merge.status !== 0) process.exitCode = 1;
}
