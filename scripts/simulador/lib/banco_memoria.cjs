'use strict';
// Supabase em memória do simulador (docs/operations/plano_simulador_por_tenant.md).
// Leituras de configuração vão para a cópia local do tenant; o resto (eventos, agenda, fila) vive só na memória.
// Nada chega ao banco real: RPC e edição sem tratamento explícito do adaptador são bloqueadas e registradas.

const crypto = require('node:crypto');

const PARAMETROS_SEM_FILTRO = new Set(['select', 'order', 'limit', 'offset', 'on_conflict']);

// Divide "a.eq.1,b.in.(x,y),and(c.eq.1,d.eq.2)" nas vírgulas de primeiro nível (fora de parênteses).
function dividirNoTopo(texto) {
  const partes = [];
  let profundidade = 0;
  let atual = '';
  for (const caractere of texto) {
    if (caractere === '(') profundidade += 1;
    if (caractere === ')') profundidade -= 1;
    if (caractere === ',' && profundidade === 0) { partes.push(atual); atual = ''; continue; }
    atual += caractere;
  }
  if (atual) partes.push(atual);
  return partes;
}

// Grupo lógico do PostgREST: or=(...) e and=(...), com grupos aninhados (and(...), or(...)) e condições coluna.op.valor.
function avaliarGrupo(linha, tipo, conteudo) {
  const itens = dividirNoTopo(conteudo.replace(/^\(|\)$/g, '')).map((item) => {
    const aninhado = /^(and|or)\((.*)\)$/.exec(item);
    if (aninhado) return () => avaliarGrupo(linha, aninhado[1], aninhado[2]);
    const ponto = item.indexOf('.');
    return () => comparar(linha, item.slice(0, ponto), item.slice(ponto + 1));
  });
  return tipo === 'or' ? itens.some((avaliar) => avaliar()) : itens.every((avaliar) => avaliar());
}

function valorDe(bruto) {
  return decodeURIComponent(bruto);
}

// Coluna simples ou campo de JSON no formato do PostgREST (metadata->>request_version).
function valorDaColuna(linha, coluna) {
  const [base, ...caminho] = coluna.split(/->>?/);
  return caminho.reduce((valor, campo) => (valor && typeof valor === 'object' ? valor[campo] : undefined), linha[base]);
}

function comparar(linha, coluna, expressao) {
  if (expressao.startsWith('not.')) return !comparar(linha, coluna, expressao.slice(4));
  const valor = valorDaColuna(linha, coluna);
  const texto = valor === null || valor === undefined ? null : String(valor);
  const [operador, ...resto] = expressao.split('.');
  const alvo = valorDe(resto.join('.'));
  switch (operador) {
    case 'eq': return texto === alvo;
    case 'neq': return texto !== alvo;
    case 'gt': return texto !== null && texto > alvo;
    case 'gte': return texto !== null && texto >= alvo;
    case 'lt': return texto !== null && texto < alvo;
    case 'lte': return texto !== null && texto <= alvo;
    case 'in': return alvo.replace(/^\(|\)$/g, '').split(',').map((item) => item.trim().replace(/^"|"$/g, '')).includes(texto);
    case 'is': return alvo === 'null' ? texto === null : texto === alvo;
    default: return true;
  }
}

// Filtro no formato do PostgREST, só com os operadores que o motor e as EXT usam.
function filtrarLinhas(linhas, endereco) {
  const url = new URL(endereco);
  let resultado = [...linhas];
  for (const [coluna, expressao] of url.searchParams) {
    if (PARAMETROS_SEM_FILTRO.has(coluna)) continue;
    if (coluna === 'or' || coluna === 'and') {
      resultado = resultado.filter((linha) => avaliarGrupo(linha, coluna, expressao));
      continue;
    }
    resultado = resultado.filter((linha) => comparar(linha, coluna, expressao));
  }
  const ordem = url.searchParams.get('order');
  if (ordem) {
    const [coluna, sentido = 'asc'] = ordem.split(',')[0].split('.');
    const fator = sentido === 'desc' ? -1 : 1;
    resultado.sort((a, b) => {
      const x = a[coluna]; const y = b[coluna];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * fator;
    });
  }
  const limite = Number(url.searchParams.get('limit'));
  return Number.isFinite(limite) && limite > 0 ? resultado.slice(0, limite) : resultado;
}

function criarBancoMemoria({ origem = 'https://simulador.supabase.co', fonte = null, gravaveis = [], rpcs = {} } = {}) {
  const base = new URL(origem);
  const tabelas = { channel_events: [] };
  const podeGravar = new Set(['channel_events', ...gravaveis]);
  const bloqueadas = [];

  function resolver(endpoint) {
    const url = new URL(endpoint, base);
    if (url.origin !== base.origin) throw new Error('SIM_HOST_NAO_PERMITIDO:' + url.hostname);
    if (!url.pathname.startsWith('/rest/v1/')) throw new Error('SIM_CAMINHO_NAO_PERMITIDO:' + url.pathname);
    const partes = url.pathname.slice('/rest/v1/'.length).split('/');
    return partes[0] === 'rpc' ? { url, rpc: partes[1] } : { url, tabela: partes[0] };
  }

  return {
    tabelas,
    inserir(tabela, linha) {
      (tabelas[tabela] ||= []).push(linha);
      return linha;
    },
    async get(endpoint) {
      const { url, tabela, rpc } = resolver(endpoint);
      if (rpc) throw new Error('SIM_RPC_EM_GET:' + rpc);
      if (fonte && fonte.atende(tabela)) return fonte.ler(url.toString());
      return filtrarLinhas(tabelas[tabela] || [], url.toString());
    },
    async post(endpoint, corpo) {
      const { tabela, rpc } = resolver(endpoint);
      if (rpc) {
        if (typeof rpcs[rpc] === 'function') return rpcs[rpc](corpo);
        bloqueadas.push('rpc ' + rpc);
        throw new Error('SIM_RPC_BLOQUEADA:' + rpc);
      }
      if (!podeGravar.has(tabela)) {
        bloqueadas.push('POST ' + tabela);
        throw new Error('SIM_ESCRITA_BLOQUEADA:' + tabela);
      }
      const linhas = (Array.isArray(corpo) ? corpo : [corpo]).map((linha) => ({
        id: crypto.randomUUID(), created_at: new Date().toISOString(), ...linha,
      }));
      (tabelas[tabela] ||= []).push(...linhas);
      return linhas;
    },
    async patch(endpoint, alteracao) {
      const { url, tabela } = resolver(endpoint);
      if (!podeGravar.has(tabela)) {
        bloqueadas.push('PATCH ' + tabela);
        throw new Error('SIM_ESCRITA_BLOQUEADA:' + tabela);
      }
      const alvo = filtrarLinhas(tabelas[tabela] || [], url.toString());
      for (const linha of alvo) Object.assign(linha, alteracao);
      return alvo;
    },
    bloqueadas: () => [...bloqueadas],
  };
}

module.exports = { criarBancoMemoria, filtrarLinhas };
