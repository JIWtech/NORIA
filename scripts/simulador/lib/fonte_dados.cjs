'use strict';
// Cópia local da configuração do tenant (docs/operations/plano_simulador_por_tenant.md, decisão de 28/11).
// Antes de cada simulação, a cópia é atualizada com leitura em produção: só GET, só tabelas de configuração e
// catálogo, sempre filtradas pelo tenant, sem conversas de clientes e sem campos com cara de credencial.
// A simulação depois lê só a cópia, guardada fora do repositório (%USERPROFILE%\.noria-simulador\<slug>\).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { filtrarLinhas } = require('./banco_memoria.cjs');

// Tabelas que podem ir para a cópia. Conversas, agenda, leads e fila ficam de fora.
const TABELAS_PERMITIDAS = new Set([
  'tenant_settings', 'channels', 'tenant_service_catalog', 'follow_up_policies',
  'product_catalog_items', 'product_catalog_item_images', 'product_catalog_assets', 'kanban_boards', 'kanban_columns',
]);
// "token" só conta como credencial quando é o nome do campo ou o seu final (access_token, token): limite de tokens
// (max_tokens, maxOutputTokens) e nome de variável de ambiente (token_env) continuam na cópia.
const CAMPO_DE_CREDENCIAL = /(secret|segredo|password|senha|api[_-]?key|service[_-]?role|authorization|bearer|credential)|(^|[_-])token$/i;

function diretorioPadrao({ env = process.env } = {}) {
  const configurado = typeof env?.NORIA_SIMULADOR_DIR === 'string' ? env.NORIA_SIMULADOR_DIR.trim() : '';
  return configurado || path.join(os.homedir(), '.noria-simulador');
}

function limparCredenciais(valor) {
  if (Array.isArray(valor)) return valor.map(limparCredenciais);
  if (!valor || typeof valor !== 'object') return valor;
  const limpo = {};
  for (const [chave, item] of Object.entries(valor)) {
    if (CAMPO_DE_CREDENCIAL.test(chave)) continue;
    limpo[chave] = limparCredenciais(item);
  }
  return limpo;
}

function selectComTenant(select) {
  const campos = String(select || '*');
  return campos === '*' || campos.split(',').map((c) => c.trim()).includes('tenant_id') ? campos : 'tenant_id,' + campos;
}

async function lerProducao({ supabaseUrl, chaveServico, fetchImpl, tabela, parametros }) {
  const base = new URL(supabaseUrl);
  const url = new URL('/rest/v1/' + tabela, base);
  for (const [chave, valor] of Object.entries(parametros)) url.searchParams.set(chave, valor);
  const resposta = await fetchImpl(url.toString(), {
    method: 'GET', headers: { apikey: chaveServico, Authorization: 'Bearer ' + chaveServico }, signal: AbortSignal.timeout(15000),
  });
  if (!resposta.ok) throw new Error('SIM_SUPABASE_HTTP_' + resposta.status + ':' + tabela);
  return resposta.json();
}

// tabelas: { nome: select } — o adaptador pede só o que o motor e a EXT do tenant leem.
async function atualizarCopia({ slug, supabaseUrl, chaveServico, tabelas, dir = diretorioPadrao(), fetchImpl = fetch, agora = () => new Date() }) {
  for (const tabela of Object.keys(tabelas)) {
    if (!TABELAS_PERMITIDAS.has(tabela)) throw new Error('SIM_TABELA_NAO_PERMITIDA:' + tabela);
  }
  const tenants = await lerProducao({ supabaseUrl, chaveServico, fetchImpl, tabela: 'tenants',
    // name entra no prompt do motor ("Empresa: ..."); sem ele a simulação diverge de produção.
    parametros: { select: 'id,slug,status,name', slug: 'eq.' + slug, limit: '2' } });
  if (!Array.isArray(tenants) || tenants.length !== 1 || tenants[0].slug !== slug) throw new Error('SIM_TENANT_NAO_ENCONTRADO:' + slug);
  const tenant = tenants[0];
  if (tenant.status !== 'active') throw new Error('SIM_TENANT_INATIVO:' + slug);

  const copiadas = {};
  for (const [tabela, select] of Object.entries(tabelas)) {
    const linhas = await lerProducao({ supabaseUrl, chaveServico, fetchImpl, tabela,
      parametros: { select: selectComTenant(select), tenant_id: 'eq.' + tenant.id } });
    if (!Array.isArray(linhas)) throw new Error('SIM_RESPOSTA_INVALIDA:' + tabela);
    if (linhas.some((linha) => linha.tenant_id !== tenant.id)) throw new Error('SIM_LINHA_DE_OUTRO_TENANT:' + tabela);
    copiadas[tabela] = limparCredenciais(linhas);
  }

  const copia = {
    contrato: 'noria_simulador_copia_v1', slug, tenant_id: tenant.id, tenant: { id: tenant.id, slug: tenant.slug, status: tenant.status, name: tenant.name ?? null },
    atualizado_em: agora().toISOString(), tabelas: copiadas,
  };
  const destino = path.join(dir, slug);
  fs.mkdirSync(destino, { recursive: true });
  // Grava num arquivo temporário e troca no fim: uma falha no meio não deixa cópia pela metade.
  const arquivo = path.join(destino, 'copia.json');
  fs.writeFileSync(arquivo + '.tmp', JSON.stringify(copia, null, 2));
  fs.renameSync(arquivo + '.tmp', arquivo);
  return copia;
}

function carregarCopia({ slug, dir = diretorioPadrao(), agora = () => new Date() }) {
  const arquivo = path.join(dir, slug, 'copia.json');
  if (!fs.existsSync(arquivo)) throw new Error('SIM_COPIA_AUSENTE:' + slug + ' (rode sem --sem-atualizar para criar)');
  const copia = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  if (copia.contrato !== 'noria_simulador_copia_v1' || copia.slug !== slug) throw new Error('SIM_COPIA_INVALIDA:' + slug);
  const idade = Math.round((agora().getTime() - Date.parse(copia.atualizado_em)) / 60000);
  return { ...copia, idade_minutos: idade };
}

// Fonte de leitura para o banco em memória: só a cópia, e só com o filtro do próprio tenant.
function criarFonteDaCopia(copia) {
  const tabelas = { ...copia.tabelas, tenants: [copia.tenant] };
  return {
    atende: (tabela) => Object.prototype.hasOwnProperty.call(tabelas, tabela),
    async ler(endereco) {
      const url = new URL(endereco);
      const tabela = url.pathname.split('/').pop();
      const campo = tabela === 'tenants' ? 'id' : 'tenant_id';
      const filtro = url.searchParams.get(campo);
      const porSlug = tabela === 'tenants' && url.searchParams.get('slug') === 'eq.' + copia.slug;
      if (!filtro && !porSlug) throw new Error('SIM_LEITURA_SEM_ESCOPO_DO_TENANT:' + tabela);
      if (filtro && filtro !== 'eq.' + copia.tenant_id) throw new Error('SIM_LEITURA_DE_OUTRO_TENANT:' + tabela);
      return JSON.parse(JSON.stringify(filtrarLinhas(tabelas[tabela], url.toString())));
    },
  };
}

module.exports = { TABELAS_PERMITIDAS, diretorioPadrao, limparCredenciais, atualizarCopia, carregarCopia, criarFonteDaCopia };
