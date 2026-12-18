'use strict';
// Avisos do vigia no grupo, sempre em linguagem de gente. O motivo técnico nunca entra aqui:
// quem chama o registra no log do serviço. `test/linguagem_humana.test.cjs` confere todos os textos.

const { ocultarSegredos, coletarSegredos, mascarar } = require('./sanitizar.cjs');
const { descreverMomento, nomeDoCliente, formatarReal, juntarLista } = require('./linguagem.cjs');

const SEM_ACESSO = '🔑 Perdi o acesso à minha conta do Claude (o login venceu ou acabou o saldo), então não consigo trabalhar. Alguém precisa renovar o acesso no Easypanel. Assim que voltar, eu continuo sozinha.';
const PROBLEMA_INSTALACAO = '🔧 Estou com um problema na minha própria instalação e não consigo trabalhar. Alguém precisa olhar os registros do vigia no Easypanel: o motivo está lá.';

// Por que uma análise, resposta ou ajuste não terminou.
const MOTIVOS_FALHA = Object.freeze({
  tempo: 'demorou demais e eu parei',
  orcamento: 'ficou mais caro do que eu posso gastar de uma vez',
  json_invalido: 'terminei sem chegar a uma conclusão clara',
  branch_divergente: 'a mudança saiu do lugar combinado e eu descartei por segurança',
  recusada: 'a correção mexia em algo que eu não posso mudar sozinha (como os testes finais ou o próprio vigia), então descartei por segurança e alguém da equipe precisa olhar',
  instavel: 'o Claude está instável agora',
  sem_acesso: 'perdi o acesso à minha conta do Claude, e alguém precisa renovar no Easypanel',
  configuracao: 'estou com um problema na minha própria instalação, e alguém precisa olhar no Easypanel',
  ocupado: 'estou no meio de outra análise agora, então pede de novo daqui a uns minutos',
  teto: 'o que ainda posso gastar hoje não dá pra um ajuste, então pede de novo amanhã',
  padrao: 'deu um problema no meio do caminho',
});

const MOTIVOS_PUBLICACAO = Object.freeze({
  entrada: 'faltava informação nessa correção',
  configuracao: 'não consegui falar com o n8n',
  build: 'não consegui montar a versão nova',
  check: 'a conferência de segurança não bateu, e isso costuma acontecer quando alguém mexe direto no n8n depois que eu preparei a correção',
  validacao: 'os testes finais não passaram',
  backup: 'não consegui guardar uma cópia da versão atual, e sem ela eu não publico',
  apply: 'o n8n não aceitou a mudança inteira',
  check_pos_apply: 'o que ficou no ar não está igual ao que eu mandei',
  marca: 'não consegui anotar qual versão está no ar',
  padrao: 'deu um problema que eu não esperava',
});
// Depois de publicar, estas falhas são todas do mesmo tipo para quem lê.
const MOTIVO_GITHUB = 'não consegui guardar a mudança no GitHub';
const ETAPAS_GITHUB = new Set(['integracao', 'registro', 'push', 'merge_dev']);

function motivoDaFalha(motivo) {
  return MOTIVOS_FALHA[motivo] || MOTIVOS_FALHA.padrao;
}

function motivoDaPublicacao(etapa) {
  if (ETAPAS_GITHUB.has(etapa)) return MOTIVO_GITHUB;
  return MOTIVOS_PUBLICACAO[etapa] || MOTIVOS_PUBLICACAO.padrao;
}

function nomeDe(d) {
  return nomeDoCliente(d.tenant, d.nomesClientes);
}

// "em Arte Bronze" ou, quando o erro não é de um cliente, "na parte interna do sistema".
function ondeFoi(d) {
  const nome = nomeDe(d);
  return nome ? `em ${nome}` : 'na parte interna do sistema';
}

// "a correção F7K2 (Arte Bronze)".
function aCorrecao(d) {
  const codigo = d.codigo ? ` ${d.codigo}` : '';
  const nome = nomeDe(d);
  return `a correção${codigo}${nome ? ` (${nome})` : ''}`;
}

function comInicialMaiuscula(texto) {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function linhaDesatualizadas(d) {
  const codigos = (Array.isArray(d.desatualizadas) ? d.desatualizadas : [])
    .map((item) => (typeof item === 'string' ? item : item?.codigo))
    .filter(Boolean);
  if (codigos.length === 0) return [];
  return [codigos.length === 1
    ? `A ${codigos[0]} mexia na mesma parte. Vou refazer em cima da versão nova e mando outro código.`
    : `As ${juntarLista(codigos)} mexiam na mesma parte. Vou refazer em cima da versão nova e mando outros códigos.`];
}

function volta(d) {
  return descreverMomento(d.volta, d.agora);
}

function textoLimite(d, depois) {
  const quando = volta(d);
  return `⏸️ Bati no limite de uso do Claude. ${quando ? `Ele libera ${quando}` : 'Não sei a hora exata em que ele libera'}. ${depois(quando)}`;
}

const RECUSAS = {
  manual: (d) => `👍 Certo, descartei ${aCorrecao(d)}.`,
  inexistente: (d) => `🤔 Não achei nenhuma correção com o código ${d.codigo || 'que você mandou'}. Confere se digitou certinho?`,
  vencido: (d) => `⌛ O código ${d.codigo || ''} venceu, porque passou de 24 horas. Se o erro voltar, eu investigo de novo e mando um código novo.`,
  usado: (d) => `O código ${d.codigo || ''} já foi usado, então não fiz nada.`,
  desatualizado: (d) => `O código ${d.codigo || ''} não vale mais, porque outra mudança entrou no ar depois dele. Vou refazer essa correção e mando um código novo.`,
  em_ajuste: (d) => `✋ Ainda estou ajustando ${aCorrecao(d)}. Quando terminar, mando o código novo.`,
  fora_de_ordem: (d) => {
    if (d.publicando) return '✋ Já estou publicando outra correção. Espera eu avisar que terminou e manda de novo.';
    const frente = d.naFrente ? ` (${d.naFrente})` : '';
    return `✋ Tem uma correção mais antiga na frente${frente}. Publique ou recuse ela primeiro e depois mande essa de novo.`;
  },
  padrao: (d) => `Não consegui fazer isso com ${aCorrecao(d)}.`,
};

const FALHAS_CONVERSA = {
  limite_plano: (d) => textoLimite(d, (quando) => (quando ? 'Me chama de novo depois disso.' : 'Me chama de novo mais tarde.')),
  sem_acesso: () => SEM_ACESSO,
  configuracao: () => PROBLEMA_INSTALACAO,
  instavel: () => '😕 O Claude está instável agora e não consegui responder. Tenta de novo daqui a alguns minutos.',
  tempo: () => '😕 Demorei demais nessa e parei. Tenta dividir a pergunta em partes menores.',
  orcamento: () => '😕 Essa pergunta ficou grande demais pra responder de uma vez. Divide em partes menores que eu respondo.',
  retrato: () => '😕 Não consegui olhar os números desse cliente agora. Tenta de novo daqui a pouco.',
  ocupado: () => '⏳ Estou no meio de outra análise e não consigo responder agora. Me chama de novo daqui a uns minutos.',
  padrao: () => '😕 Me enrolei aqui e não consegui responder. Pode mandar de novo?',
};

const AVISOS = {
  // Investigação
  falha_investigador: (d) => (d.desistiu
    ? `🙋 Tentei ${d.tentativas || 3} vezes e não consegui resolver o erro que apareceu ${ondeFoi(d)}: ${motivoDaFalha(d.motivo)}. Parei pra não gastar à toa, e alguém da equipe precisa olhar esse. Se ele continuar acontecendo amanhã, eu tento outra vez.`
    : `⚠️ Apareceu um erro ${ondeFoi(d)} e ainda não descobri a causa: ${motivoDaFalha(d.motivo)}. Vou tentar de novo sozinha e só volto a falar disso quando tiver novidade.`),
  limite_plano: (d) => textoLimite(d, (quando) => (quando
    ? 'Volto sozinha nessa hora e continuo de onde parei.'
    : 'Volto sozinha assim que liberar e continuo de onde parei.')),
  sem_acesso: () => SEM_ACESSO,
  configuracao: () => PROBLEMA_INSTALACAO,
  instavel: () => '😕 O Claude está instável faz mais de uma hora e não estou conseguindo investigar os erros. Continuo tentando sozinha.',
  teto_diario: (d) => {
    const gasto = Number.isFinite(d.gastoUsd) && Number.isFinite(d.tetoUsd)
      ? ` (${formatarReal(d.gastoUsd, d.cotacao)} de ${formatarReal(d.tetoUsd, d.cotacao)})`
      : '';
    const quando = volta(d);
    return `⏸️ Já gastei o que podia por hoje investigando erros${gasto}. Volto sozinha ${quando || 'quando o dia virar'}.`;
  },
  vigia_parado: () => '⚠️ Faz mais de uma hora que não consigo olhar os erros das IAs. Pode ser um dos sistemas que eu consulto fora do ar ou um problema meu. Continuo tentando sozinha a cada 45 minutos. Se amanhã eu avisar de novo, alguém precisa olhar os registros do vigia no Easypanel.',

  // Versões no ar
  sem_marca: (d) => `⏸️ Apareceu um erro ${ondeFoi(d)}, mas não sei qual versão está no ar lá, então não mexi em nada. Alguém precisa registrar essa versão (o passo a passo está no manual do vigia).`,
  sem_marcas: () => '⏸️ Ainda não sei qual versão de cada IA está no ar, então não consigo investigar nenhum erro. Falta o registro inicial das versões (o passo a passo está no manual do vigia).',
  fora_do_dev: (d, limpar) => [
    '⚠️ O que está no ar está diferente do que está no GitHub nestas partes:',
    ...(Array.isArray(d.nomes) ? d.nomes : []).map((nome) => `• ${limpar(nome)}`),
    'Enquanto estiver assim eu não mexo nelas, pra não apagar o trabalho de ninguém. Quando o GitHub tiver a mesma versão, eu volto sozinha.',
  ].join('\n'),
  sincronizacao_falhou: () => '⚠️ Não consegui conferir se o que está no ar é igual ao que está no GitHub. Por segurança, não mexo em nada até conseguir. Continuo tentando sozinha.',
  branch_divergente: (d) => `🚫 Na análise do erro ${ondeFoi(d)}, a mudança saiu do lugar combinado. Descartei por segurança, e alguém da equipe precisa olhar esse caso.`,

  // Publicação
  publicado: (d, limpar) => [
    `✅ Pronto! ${comInicialMaiuscula(aCorrecao(d))} já está no ar${d.autorNome || d.autor ? `, aprovada por ${limpar(d.autorNome || d.autor)}` : ''}.`,
    'Guardei a versão anterior, então dá pra voltar atrás se algo ficar estranho.',
    ...linhaDesatualizadas(d),
  ].join('\n'),
  recusado: (d) => (RECUSAS[d.motivo] || RECUSAS.padrao)(d),
  falha_publicacao: (d) => (d.publicado === true
    ? [
      `⚠️ Publiquei ${aCorrecao(d)}, mas nem tudo deu certo: ${motivoDaPublicacao(d.etapa)}.`,
      'Alguém da equipe precisa conferir antes da próxima publicação. A versão anterior está guardada, se precisar voltar atrás.',
      ...linhaDesatualizadas(d),
    ].join('\n')
    : `❌ Não publiquei ${aCorrecao(d)}: ${motivoDaPublicacao(d.etapa)}. Nada mudou pros clientes. Esse código não vale mais, e alguém da equipe precisa olhar.`),
  conflito_dev: (d) => [
    `⚠️ ${comInicialMaiuscula(aCorrecao(d))} já está no ar, mas alguém mexeu no mesmo trecho no GitHub e eu não consegui juntar as duas versões.`,
    `Alguém precisa juntar à mão antes da próxima publicação${d.branch ? ` (a minha versão se chama ${d.branch})` : ''}.`,
    ...linhaDesatualizadas(d),
  ].join('\n'),
  publicacao_interrompida: (d) => `⚠️ Fui reiniciada bem no meio de uma publicação e não sei se ${aCorrecao(d)} chegou a entrar no ar. Alguém precisa conferir no n8n antes de publicar outra coisa.`,

  comando_falhou: (d) => (d.incerto === true
    ? `⚠️ Deu um problema no fim da publicação e não sei se ${aCorrecao(d)} entrou inteira no ar. Alguém precisa conferir no n8n antes de publicar outra coisa.`
    : `😕 Deu um problema e não consegui mexer com ${aCorrecao(d)}. Nada mudou pros clientes. Pode mandar de novo daqui a pouco?`),

  // Conversa e ajustes
  conversa_interrompida: (d) => (d.quantas > 1
    ? '⚠️ Fui reiniciada antes de responder as últimas mensagens de vocês. Podem mandar de novo?'
    : '⚠️ Fui reiniciada antes de terminar de te responder. Pode mandar de novo?'),
  teto_conversa: (d) => {
    const quando = volta(d);
    return `⏸️ Já gastei o que podia por hoje. Volto a conversar ${quando || 'quando o dia virar'}. Publicar e recusar continuam funcionando.`;
  },
  // `descartado`: houve mudança, mas ela não ficou boa o bastante para ir ao ar.
  ajuste_sem_mudanca: (d, limpar) => [
    [
      d.descartado ? 'Tentei o ajuste, mas não ficou seguro pra ir pro ar, então descartei.' : 'Olhei de novo e não precisei mudar nada.',
      d.explicacao ? limpar(d.explicacao) : '',
    ].filter(Boolean).join(' '),
    ...(d.codigo ? [`A correção ${d.codigo} continua valendo.`] : []),
  ].join('\n'),
  ajuste_falhou: (d) => {
    const motivo = d.motivo === 'limite_plano'
      ? `bati no limite de uso do Claude${volta(d) ? `, que libera ${volta(d)}` : ''}`
      : motivoDaFalha(d.motivo);
    const continua = d.codigo ? ` A correção ${d.codigo} continua valendo como estava.` : '';
    return `😕 Não consegui terminar o ajuste: ${motivo}.${continua}`;
  },
  ajuste_interrompido: (d) => {
    const codigos = Array.isArray(d.codigos) ? d.codigos.filter(Boolean) : [];
    const quais = codigos.length > 1
      ? `As correções ${juntarLista(codigos)} voltaram`
      : `A correção${codigos.length === 1 ? ` ${codigos[0]}` : ''} voltou`;
    return `⚠️ Fui reiniciada no meio de um ajuste. ${quais} a valer como antes. Se ainda quiser o ajuste, é só pedir de novo.`;
  },
  conversa_falhou: (d) => (FALHAS_CONVERSA[d.motivo] || FALHAS_CONVERSA.padrao)(d),
};

const TIPOS_AVISO = Object.freeze(Object.keys(AVISOS));

// Formata um aviso para o grupo. `nomesClientes` (slug -> nome) vem do cadastro guardado no estado.
function formatarAviso(tipo, dados = {}) {
  if (!Object.hasOwn(AVISOS, tipo)) throw new Error(`Tipo de aviso desconhecido: ${String(tipo)}`);
  const d = dados && typeof dados === 'object' ? dados : {};
  const segredos = coletarSegredos(d);
  const limpar = (texto) => mascarar(ocultarSegredos(String(texto), segredos)).trim();
  return ocultarSegredos(AVISOS[tipo](d, limpar), segredos);
}

module.exports = { formatarAviso, TIPOS_AVISO };
