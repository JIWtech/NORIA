'use strict';

// Horário de silêncio: de madrugada o vigia não manda nada sozinho no grupo. Só responde quando alguém
// o chama (a conversa chega pelo webhook e não passa por aqui). Padrão 23h–7h de Brasília;
// NORIA_VIGIA_SILENCIO aceita "22-6" ou "desligado". Valor inválido mantém o padrão.

const PADRAO = { inicio: 23, fim: 7 };

const HORA_BRASILIA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', hourCycle: 'h23', hour: '2-digit',
});

function lerJanelaSilencio(env = {}) {
  const valor = String(env.NORIA_VIGIA_SILENCIO ?? '').trim().toLowerCase();
  if (valor === 'desligado' || valor === 'off') return null;
  const partes = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(valor);
  if (!partes) return { ...PADRAO };
  const inicio = Number(partes[1]);
  const fim = Number(partes[2]);
  if (inicio > 23 || fim > 23 || inicio === fim) return { ...PADRAO };
  return { inicio, fim };
}

function emSilencio(agora, janela) {
  if (!janela) return false;
  const hora = Number(HORA_BRASILIA.format(agora));
  return janela.inicio > janela.fim
    ? hora >= janela.inicio || hora < janela.fim
    : hora >= janela.inicio && hora < janela.fim;
}

function descreverJanela(janela) {
  return `${janela.inicio}h–${janela.fim}h`;
}

module.exports = { lerJanelaSilencio, emSilencio, descreverJanela };
