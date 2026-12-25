export function formatDate(value) {
  if (!value) return 'Agora';
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Agora';
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return 'Agora';
  }
}

// Data no fuso do tenant; fuso ausente ou inválido cai no do navegador.
export function formatInZone(epoch, timeZone, options, locale = 'pt-BR') {
  try {
    return new Intl.DateTimeFormat(locale, timeZone ? { ...options, timeZone } : options).format(new Date(epoch));
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(new Date(epoch));
  }
}

export function compareDateLabel(a, b) {
  const epochA = a ? Date.parse(a) : 0;
  const epochB = b ? Date.parse(b) : 0;
  return (Number.isNaN(epochA) ? 0 : epochA) - (Number.isNaN(epochB) ? 0 : epochB);
}
