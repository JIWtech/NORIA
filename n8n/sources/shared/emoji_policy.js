// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Funções puras de emoji na resposta; usa normalizeText.
function containsEmoji(value) {
  return /[\p{Extended_Pictographic}\u2600-\u27BF]/u.test(
    String(value || '')
  );
}

function stripEmojis(value) {
  return String(value || '')
    .replace(/[\p{Extended_Pictographic}\u2600-\u27BF]/gu, '')
    .replace(/[\uFE0E\uFE0F\u200D\u20E3]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1')
    .trim();
}

function previousAssistantUsedEmoji(history = []) {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];

    if (item?.response_text) {
      return containsEmoji(item.response_text);
    }

    if (item?.direction === 'outbound' && item?.message_text) {
      return containsEmoji(item.message_text);
    }
  }

  return false;
}

function enforceEmojiPolicy(text, history = [], classification = {}) {
  let output = String(text || '');

  const complaint = normalizeText(classification?.service).includes('reclamacao');
  if (complaint) {
    return stripEmojis(output);
  }

  let seen = 0;
  output = output.replace(
    /[\p{Extended_Pictographic}\u2600-\u27BF](?:\uFE0F|\u200D[\p{Extended_Pictographic}\u2600-\u27BF])*/gu,
    (emoji) => (++seen <= 1 ? emoji : '')
  );

  return output
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
