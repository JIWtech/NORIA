// Erro de mídia gravado no evento: curto, em uma linha e sem URL.
function compactMediaError(error, fallback) {
  return String(error?.message || error || fallback)
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 180);
}
