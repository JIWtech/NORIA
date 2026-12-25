'use strict';
// Limpeza de fotos e áudios de conversas com mais de 3 meses (decisão do João em 24/12/2026).
//
// Só confere (padrão):   node scripts/limpar_midias_antigas.cjs
// Apaga de verdade:      NORIA_CLEANUP_AUTHORIZED=1 node scripts/limpar_midias_antigas.cjs --apagar --esperado <total da conferência>
//
// Apagar não tem volta. Por isso exige a autorização do responsável e o mesmo total visto na conferência.
// Vídeos e documentos ficam de fora: a decisão citou só fotos e áudios.
// Usa a API do Storage porque o Supabase bloqueia a exclusão direta por SQL (protect_objects_delete).

const BUCKET = 'channel-media';
const MESES = 3;
const TIPOS = ['image', 'audio'];
const PAGINA = 1000;
const LOTE = 100;
const PASTAS_EM_PARALELO = 8;

function limiteDeRetencao(agora, meses = MESES) {
  const limite = new Date(agora);
  const dia = limite.getUTCDate();
  limite.setUTCDate(1);
  limite.setUTCMonth(limite.getUTCMonth() - meses);
  const ultimoDia = new Date(Date.UTC(limite.getUTCFullYear(), limite.getUTCMonth() + 1, 0)).getUTCDate();
  limite.setUTCDate(Math.min(dia, ultimoDia));
  return limite;
}

// Sem data ou sem tipo confiável, o arquivo é mantido.
function vencido(arquivo, limite) {
  const criado = Date.parse(arquivo.created_at || '');
  const tipo = String(arquivo.metadata?.mimetype || '').split('/')[0];
  return Number.isFinite(criado) && criado < limite.getTime() && TIPOS.includes(tipo);
}

function clienteStorage({ url, chave, buscar = fetch }) {
  const chamar = async (metodo, caminho, corpo) => {
    const resposta = await buscar(`${url.replace(/\/$/, '')}/storage/v1/object${caminho}`, {
      method: metodo,
      headers: { apikey: chave, authorization: `Bearer ${chave}`, 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(60000),
    });
    if (!resposta.ok) throw new Error(`STORAGE_${metodo}_${resposta.status}`);
    return resposta.json();
  };
  return {
    async listar(prefixo) {
      const itens = [];
      for (let offset = 0; ; offset += PAGINA) {
        const pagina = await chamar('POST', `/list/${BUCKET}`, { prefix: prefixo, limit: PAGINA, offset, sortBy: { column: 'name', order: 'asc' } });
        itens.push(...pagina);
        if (pagina.length < PAGINA) return itens;
      }
    },
    apagar: caminhos => chamar('DELETE', `/${BUCKET}`, { prefixes: caminhos }),
  };
}

// Pastas vêm da API sem id. Os arquivos ficam em <cliente>/<canal>/<contato>/.
async function levantar(storage, limite) {
  const vencidos = [];
  let pastas = [''];
  while (pastas.length) {
    const proximas = [];
    for (let i = 0; i < pastas.length; i += PASTAS_EM_PARALELO) {
      await Promise.all(pastas.slice(i, i + PASTAS_EM_PARALELO).map(async pasta => {
        for (const item of await storage.listar(pasta)) {
          const caminho = pasta ? `${pasta}/${item.name}` : item.name;
          if (!item.id) proximas.push(caminho);
          else if (vencido(item, limite)) vencidos.push({ caminho, bytes: Number(item.metadata?.size) || 0 });
        }
      }));
    }
    pastas = proximas;
  }
  return vencidos.sort((a, b) => a.caminho.localeCompare(b.caminho));
}

function resumirPorCliente(vencidos) {
  const resumo = {};
  for (const { caminho, bytes } of vencidos) {
    const cliente = caminho.split('/')[0];
    resumo[cliente] ||= { arquivos: 0, bytes: 0 };
    resumo[cliente].arquivos += 1;
    resumo[cliente].bytes += bytes;
  }
  return resumo;
}

async function limpar({ storage, agora = new Date(), apagar = false, esperado = null, autorizado = false }) {
  if (apagar && !autorizado) throw new Error('NORIA_CLEANUP_AUTHORIZED=1 é obrigatório para apagar');
  if (apagar && !Number.isInteger(esperado)) throw new Error('--esperado <total da conferência> é obrigatório para apagar');
  const limite = limiteDeRetencao(agora);
  const vencidos = await levantar(storage, limite);
  const resultado = { limite: limite.toISOString(), total: vencidos.length, clientes: resumirPorCliente(vencidos), apagados: 0 };
  if (!apagar) return resultado;
  if (vencidos.length !== esperado) throw new Error(`TOTAL_DIFERENTE: a conferência tinha ${esperado}, agora são ${vencidos.length}`);
  for (let i = 0; i < vencidos.length; i += LOTE) {
    const removidos = await storage.apagar(vencidos.slice(i, i + LOTE).map(item => item.caminho));
    resultado.apagados += removidos.length;
  }
  return resultado;
}

async function principal(argumentos = process.argv.slice(2), env = process.env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios');
  const posicao = argumentos.indexOf('--esperado');
  const resultado = await limpar({
    storage: clienteStorage({ url: env.SUPABASE_URL, chave: env.SUPABASE_SERVICE_ROLE_KEY }),
    apagar: argumentos.includes('--apagar'),
    esperado: posicao >= 0 ? Number(argumentos[posicao + 1]) : null,
    autorizado: env.NORIA_CLEANUP_AUTHORIZED === '1',
  });
  console.log(`Fotos e áudios anteriores a ${resultado.limite.slice(0, 10)}: ${resultado.total}`);
  for (const [cliente, { arquivos, bytes }] of Object.entries(resultado.clientes)) {
    console.log(`  ${cliente}: ${arquivos} arquivos, ${(bytes / 1048576).toFixed(1)} MB`);
  }
  console.log(argumentos.includes('--apagar') ? `Apagados: ${resultado.apagados}` : 'Só conferência: nada foi apagado.');
}

if (require.main === module) principal().catch(erro => { console.error(erro.message); process.exitCode = 1; });

module.exports = { limiteDeRetencao, vencido, clienteStorage, limpar };
