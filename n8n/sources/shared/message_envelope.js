// Abre os invólucros da mensagem do WhatsApp (temporária, visualização única, documento com legenda), em qualquer ordem, e
// devolve o conteúdo. Projetado pelo build nos nós de entrada do Roteador; edite aqui e copie para as regiões (ver
// scripts/lib/shared_regions.cjs).
const MESSAGE_WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage'];
function unwrapWhatsappMessage(raw) {
  let message = raw?.data?.message || raw?.message || raw || {};
  for (let depth = 0; depth < 5; depth += 1) {
    const wrapper = MESSAGE_WRAPPERS.find(key => message[key]?.message);
    if (!wrapper) break;
    message = message[wrapper].message;
  }
  return message;
}
