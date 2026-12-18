'use strict';

// Horários do caso em Brasília para o investigador. Os instantes ISO continuam em UTC no pacote;
// estes campos evitam que ele confunda o dia (21h56 de 17/12 em Brasília é 00h56 de 18/12 em UTC).

const FORMATO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', hourCycle: 'h23',
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

function horaBrasilia(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) return null;
  const partes = Object.fromEntries(FORMATO.formatToParts(data).map((p) => [p.type, p.value]));
  return `${partes.day}/${partes.month}/${partes.year} ${partes.hour}:${partes.minute}`;
}

// Cópia do grupo com `ultimoBrasilia` e `quandoBrasilia` em cada exemplo.
function horariosDoGrupo(grupo = {}) {
  const exemplos = Array.isArray(grupo.exemplos) ? grupo.exemplos : [];
  return {
    ultimoBrasilia: horaBrasilia(grupo.ultimo),
    exemplos: exemplos.map((exemplo) => ({ ...exemplo, quandoBrasilia: horaBrasilia(exemplo?.quando) })),
  };
}

module.exports = { horaBrasilia, horariosDoGrupo };
