'use strict';
// Saída do `claude -p --output-format stream-json --verbose`: um evento JSON por linha.
// Guarda o uso do plano (evento rate_limit_event) e repassa só o resto — o evento final `result` e texto solto —,
// para a conversa inteira do Claude (leituras de arquivo, saídas de teste) não estourar o limite de saída.

const TIPOS_DESCARTADOS = new Set(['system', 'assistant', 'user', 'stream_event']);
const NOVA_LINHA = 0x0a;
const ABRE_CHAVE = 0x7b;

function fracao(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0 ? valor : null;
}

// rate_limit_info → { cincoHoras, semana } em fração (0.77 = 77% usado), ou null sem nenhum dado.
function lerUsoDoPlano(info) {
  if (!info || typeof info !== 'object') return null;
  const janelas = info.unifiedWindows && typeof info.unifiedWindows === 'object' ? info.unifiedWindows : {};
  let cincoHoras = fracao(janelas.five_hour?.utilization);
  let semana = fracao(janelas.seven_day?.utilization);
  if (cincoHoras === null && info.rateLimitType === 'five_hour') cincoHoras = fracao(info.utilization);
  if (semana === null && info.rateLimitType === 'seven_day') semana = fracao(info.utilization);
  return cincoHoras === null && semana === null ? null : { cincoHoras, semana };
}

// `repassar(buf)` recebe o que deve ir para a saída guardada. Linha que começa com "{" espera inteira (até
// `limiteLinhaBytes`) para ser lida como evento; o resto passa direto. Evento maior que o limite é descartado.
function criarFiltroStream(repassar, { limiteLinhaBytes }) {
  let modo = 'inicio'; // inicio | evento | texto | descartando
  let pendentes = [];
  let tamanho = 0;
  let plano = null;

  function decidir(buf) {
    let evento = null;
    try {
      evento = JSON.parse(buf.toString('utf8'));
    } catch {
      // Não é um evento inteiro (JSON em várias linhas, texto): vai como está.
    }
    if (evento && typeof evento === 'object' && !Array.isArray(evento)) {
      if (evento.type === 'rate_limit_event') {
        plano = lerUsoDoPlano(evento.rate_limit_info) || plano;
        return;
      }
      if (TIPOS_DESCARTADOS.has(evento.type)) return;
    }
    repassar(buf);
  }

  function fecharEvento() {
    const linha = Buffer.concat(pendentes, tamanho);
    pendentes = [];
    tamanho = 0;
    decidir(linha);
  }

  function adicionar(trecho) {
    let resto = Buffer.isBuffer(trecho) ? trecho : Buffer.from(String(trecho), 'utf8');
    while (resto.length > 0) {
      if (modo === 'inicio') modo = resto[0] === ABRE_CHAVE ? 'evento' : 'texto';
      const fim = resto.indexOf(NOVA_LINHA);
      const pedaco = fim === -1 ? resto : resto.subarray(0, fim + 1);
      resto = fim === -1 ? Buffer.alloc(0) : resto.subarray(fim + 1);

      if (modo === 'texto') {
        repassar(pedaco);
      } else if (modo === 'evento') {
        pendentes.push(pedaco);
        tamanho += pedaco.length;
        if (tamanho > limiteLinhaBytes) {
          pendentes = [];
          tamanho = 0;
          modo = 'descartando';
        } else if (fim !== -1) {
          fecharEvento();
        }
      }
      if (fim !== -1) modo = 'inicio';
    }
  }

  function terminar() {
    if (modo === 'evento' && tamanho > 0) fecharEvento();
    modo = 'inicio';
  }

  return { adicionar, fim: terminar, plano: () => plano };
}

module.exports = { criarFiltroStream, lerUsoDoPlano };
