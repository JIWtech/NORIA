// Cada regra da Gênesis em um lugar só: tom e condução ficam no prompt do tenant; as instruções da EXT trazem só o contrato
// dos campos. O prompt é a cópia fiel do que está no ar. Sem rede.
// Rodar: node --test scripts/test_genesis_instructions_single_source.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const prompt = read('clients/wesley_automoveis/prompts/system_prompt_no_ar_2026-12-24.txt');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const loadInstructions = async () => (await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData',
  'return genesisDialogueInstructions();\n' + read('n8n/sources/genesis_extension.js')).call({ helpers: {} }, {}, {}, {}, () => ({}))).join('\n');

// [regra, como está no prompt, como estava repetida na EXT]
const promptRules = [
  ['combustível não é câmbio', /Combustível flex não identifica câmbio/, /câmbio flex/i],
  ['entrada não segue a recusa da compra direta', /NÃO aplique rejected_purchase_brands/, /rejeições de marca\/ano da compra direta/],
  ['pergunta de política sobre entrada', /“aceitam minha moto de entrada\?”/, /aceitam minha moto de entrada/],
  ['cartão não é financiamento', /max_installments do cartão é só parcelamento no cartão/, /max_installments do método credit_card/],
  ['coleta completa encaminha qualquer lead', /mesmo para lead morno ou frio/, /sem depender de ser lead quente/],
  ['informalidade sem imitar erros', /acompanhando a informalidade do cliente sem imitar erros/, /sem imitar erros/],
  ['quando dizer o preço', /Preço entra na apresentação inicial ou quando pedido/, /preço na apresentação inicial/],
  ['item escolhido não devolve a lista', /action=catalog serve a lista/, /action=catalog é para pedido de lista/],
  ['sim responde à última pergunta', /Um “sim” responde à ÚLTIMA pergunta/, /Um sim responde à última pergunta/],
  ['informação que falta', /diga com naturalidade que ela não está confirmada/, /Não use um menu de fallback/],
  ['gírias e erros', /Interprete gírias, erros/, /abreviacoes, girias/],
  ['ambiguidade pede uma pergunta', /faça UMA pergunta curta de esclarecimento/, /NAO chute/],
  ['mensagem atual antes da pendência', /Dúvidas e correções atuais vêm antes de dados pendentes/, /repetir um campo pendente/],
  ['correção do cliente não é loop', /não trate como loop/, /como loop ou frustracao/],
  ['compra e venda simultâneas', /Em compra e venda simultâneas/, /compra e venda simultaneas/],
  ['foto é a resposta', /a própria foto é a resposta/, /foto é a resposta/],
  ['não afirmar se a foto está disponível', /nunca diga que a foto está ou não está disponível/, /nunca diga que a foto está ou não está disponível/],
  ['confirmação depois de concluir', /Depois de concluir, “ok”/, /só confirmar com ok/],
  ['quem vai à loja não manda fotos', /pretende visitar, acolha e pare de pedir fotos/, /pare de pedir fotos/],
  ['referência ao catálogo mostrado', /use a posição original de recent_catalog/, /usando recent_catalog e referral/],
];

test('regra de tom e condução está no prompt no ar e não se repete nas instruções da EXT', async () => {
  const instructions = await loadInstructions();
  for (const [name, inPrompt, inExtension] of promptRules) {
    assert.match(prompt, inPrompt, 'sumiu do prompt: ' + name);
    assert.doesNotMatch(instructions, inExtension, 'repetida na EXT: ' + name);
  }
});

test('o contrato dos campos continua nas instruções da EXT', async () => {
  const instructions = await loadInstructions();
  for (const field of ['response_contract', 'references.product_references', 'contextual_reference.displayed_catalog', 'last_photo_sent',
    'dialogue_plan.next_requirement', 'year_unknown', 'payment_evidence', 'name_proof_kind', 'purchase_refusals', 'price_source', 'referral.ad_vehicles']) {
    assert.ok(instructions.includes(field), field);
  }
  assert.match(instructions, /sem veículo da loja escolhido[^\n]*pergunte qual/);
});
