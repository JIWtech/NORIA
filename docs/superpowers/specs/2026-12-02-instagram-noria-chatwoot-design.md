# Instagram da Noria atendido pela IA, com o Chatwoot como ponte

Data: 02/12/2026. Decisões do dono na conversa de 02/12: Chatwoot como peça fixa da Noria ("ok, pode seguir"),
fluxo separado do motor do WhatsApp ("então montamos algo separado para o instagram"), primeira versão só no
Instagram da própria Noria, como modelo ("por enquanto deixaria só no insta da Noria como modelo"), e este
desenho ("pode seguir com esse plano").

## Intenção

A Noria quer oferecer atendimento por IA no direct do Instagram, como o ManyChat, sem a API paga de terceiros.
Antes de abrir para os clientes, o Instagram da própria Noria vira o modelo: as mensagens do direct são
atendidas pela mesma recepcionista virtual que já atende o WhatsApp da Noria (coleta nome, cargo, setor e
número de funcionários do comercial e passa para a equipe), as conversas aparecem no painel da Noria e a
equipe responde por lá.

## Metas

- Mensagem no direct do Instagram da Noria recebe resposta da IA com o prompt que a Noria já usa no WhatsApp
  (`tenant_settings.settings.system_prompt`, revisão `noria_recepcao_v1`).
- A conversa aparece no painel da Noria (Conversas e Kanban) com o ícone do Instagram, em tempo real.
- Quando a IA marca `[HUMANO_SOLICITADO]`, a conversa vai para "Aguardando humano" e a IA para de responder.
- A equipe responde pelo painel; a resposta sai no direct e a IA fica parada naquela conversa até ela ser
  encerrada.
- Desligar o Instagram da Noria sem mexer no WhatsApp.

## Fora do escopo (primeira versão)

- Cartão "Conectar Instagram" no painel para os clientes. O Instagram da Noria é conectado pelo dono
  direto no Chatwoot. O cartão entra quando a Noria abrir o canal para clientes, o que também depende da
  aprovação do app pela Meta (App Review e verificação da empresa).
- Outros tenants.
- Agendamento, follow-up, envio de foto do catálogo, áudio e mudanças de coluna além de "Aguardando humano"
  e "Com humano".
- Anexos enviados pela equipe no Instagram (o roteador já recusa anexo fora do WhatsApp; continua assim).

## Anti-metas (falha mesmo que funcione)

- Qualquer mudança no motor do WhatsApp (`n8n/sources/noria_core.js` e o workflow 3N5oN6sxtir9lFrA, exceto
  o roteador de comandos, ver abaixo) ou no atendimento dos tenants de WhatsApp.
- Uma mensagem de uma conta ou caixa do Chatwoot chegar a um tenant que não é o dono dela.
- A IA responder depois que a equipe assumiu, ou responder várias vezes a uma pessoa que mandou a pergunta
  em pedaços.
- Campanha (Broadcasts) para contatos do Instagram. A Meta só permite responder até 24 h depois da última
  mensagem do contato.
- Token do Chatwoot ou da Meta no navegador, no repositório ou no chat.
- A IA informar preço ou inventar dado (o prompt já proíbe; o fluxo não pode contornar isso).

## Restrições

- Isolamento por tenant (AGENTS.md, regra 2): o tenant vem do cadastro do canal no Supabase, nunca de um
  parâmetro da URL ou do corpo da mensagem.
- Sem hardcode conversacional (regra 3): o que a IA diz vem do prompt da empresa; o código só faz parsing
  técnico e aplica a marcação `[HUMANO_SOLICITADO]`.
- Publicar workflow, alterar o Supabase de produção, aplicar migração e mandar mensagem real no Instagram
  só com autorização explícita do dono, a cada vez.
- Gemini real custa dinheiro: testes automatizados usam Gemini falso; testes reais são poucos e em sequência.
- Regras da Meta: conta do Instagram profissional; resposta só até 24 h depois da última mensagem do contato;
  enquanto o app da Meta estiver em modo de desenvolvimento, só contas testadoras funcionam.

## Abordagens consideradas

1. **Fluxo próprio no n8n, no modelo do Telegram (escolhida pelo dono).** O Chatwoot avisa o n8n, um fluxo
   separado carrega o prompt e o histórico da empresa, chama o Gemini, responde pelo Chatwoot e grava em
   `channel_events` com `channel_type = 'instagram'`. Troca: uma lógica de conversa paralela e mais simples
   que a do WhatsApp, mantida à parte.
2. **Robô do próprio Chatwoot** (automação por palavra-chave ou a IA dele, paga). Descartada: não usa o
   prompt da Noria e o atendimento ficaria fora do painel.
3. **Motor do WhatsApp com o canal parametrizado.** Descartada pelo dono: o motor tem `whatsapp` fixo em ~45
   consultas e envia direto pela Evolution; mudar isso mexe no atendimento de todos os tenants.

## Como funciona hoje (o que o desenho aproveita)

- **Banco multicanal.** `channels` tem `type`, `external_id`, `config` e `status`; o WhatsApp tem trava contra
  instância de dois tenants (`20261127145455_channel_instance_isolation.sql`, função
  `magia_resolve_whatsapp_channel`, só `service_role`).
- **Painel.** Lê `channel_events` agrupado por `(channel_type, external_conversation_id)`
  (`conversation_latest_events_light`) e escuta o Realtime de `channel_events`. Já tem filtro, ícone e chip do
  Instagram em Conversas e no Kanban, mostrados quando `instagram` está em `settings.enabled_channels`. A
  coluna do card vem do último evento (`app/src/services/kanban/cardRouting.js`): `handoff = true` ou
  `ai_provider = 'human_lock'` leva a "Aguardando humano"; `sender_type = 'agent'` ou
  `service = 'manual_reply'` leva a "Com humano".
- **Precedente.** `n8n/code/telegram_multitenant_process.js` (gerado por
  `scripts/build_telegram_multitenant_workflow.js`): histórico pelos últimos eventos, trava humana
  (`conversationControl`), fronteira de conversa encerrada, chamada ao Gemini e marcação
  `[HUMANO_SOLICITADO]`. Serve de modelo de estrutura, não de código a copiar: ele pega o tenant da URL, o que
  aqui é proibido.
- **Envio manual.** `n8n/code/command_router.js` já aceita `channel_type = 'instagram'`, mas envia pela Graph
  API com `INSTAGRAM_PAGE_ACCESS_TOKEN_<SLUG>` (`sendInstagram`). Esse caminho muda para o Chatwoot.
- **Noria.** Tenant `noria` ativo, WhatsApp ativo, `ai_model = gemini-3.5-flash-lite`,
  `gemini_daily_limit = 200`, `debounce_window_ms = 12000`, `enabled_channels = ["whatsapp"]`.
- **Chatwoot.** 4.13.0 em `https://auton8n-chatwoot.tplv5d.easypanel.host`, com onboarding concluído. A
  caixa do Instagram é criada pelo login empresarial do Instagram; o callback não exige login no Chatwoot e,
  se a conta já existir, só atualiza o token (conferido no código-fonte).

## Desenho

### Peças

1. **Chatwoot (configuração, feita pelo dono).** A conta já criada no onboarding vira a conta da Noria. Nela:
   - a caixa de entrada do Instagram da Noria;
   - um robô (Agent Bot) ligado a essa caixa, só para avisar o n8n (URL do webhook com o segredo);
   - um usuário dedicado, "Noria IA", administrador **só da conta da Noria**. O token de acesso dele vai para
     as variáveis do n8n e é o único usado para ler e enviar mensagens. *Decisão do construtor:* o token do
     Agent Bot não lê mensagens nem conversas, e o token do administrador geral alcançaria todas as contas
     (todos os clientes, no futuro); o usuário dedicado por conta mantém o isolamento.
2. **Cadastro do canal (Supabase).** Uma linha em `channels` para a Noria: `type = 'instagram'`,
   `external_id` identificando a caixa no Chatwoot (conta + caixa), `config` com `chatwoot_account_id`,
   `chatwoot_inbox_id` e o @ do Instagram, `status = 'active'`. `instagram` entra em
   `settings.enabled_channels` da Noria.
3. **Migração.** Trava para que uma mesma caixa do Chatwoot não pertença a dois tenants (como a do WhatsApp)
   e uma função só para `service_role` que resolve o canal a partir de `(conta, caixa)` do Chatwoot,
   devolvendo tenant e configuração. Com arquivo de rollback.
4. **Fluxo novo no n8n: "NORIA - Instagram (Chatwoot)".** Código em `n8n/code/instagram_chatwoot_process.js`,
   gerador em `scripts/build_instagram_chatwoot_workflow.cjs`, workflow em `n8n/workflows/`.
5. **Roteador de comandos.** O envio manual para `instagram` passa a usar a API do Chatwoot. O caminho da
   Graph API com token de página sai. O encerramento não muda (só grava o evento).
6. **Painel.** Broadcasts não oferece Instagram como canal de campanha, mesmo com `instagram` em
   `enabled_channels`. Nada mais muda: filtros, ícones e colunas já existem.

### Recebimento (fluxo novo)

1. O Chatwoot chama o webhook do n8n com o evento `message_created`.
2. **Autenticidade.** O webhook só aceita requisições com o segredo configurado no n8n. Os dados usados
   (texto, remetente, conversa) são conferidos na API do Chatwoot com o token do usuário "Noria IA", e não
   lidos só do corpo recebido.
3. **Tenant.** `(conta, caixa)` do Chatwoot → função de resolução → tenant e canal. Canal inexistente,
   inativo ou de tenant inativo: registra no log de execução e não responde.
4. **Filtro.** Só mensagens recebidas do contato (`incoming`) disparam a IA. Mensagens enviadas pelo usuário
   "Noria IA" (IA e roteador) são ignoradas (sem eco). Mensagem enviada por alguém direto na tela do Chatwoot é
   gravada como resposta humana (`sender_type = 'agent'`), para o painel mostrar e a IA parar.
5. **Gravação.** Toda mensagem recebida vira um evento em `channel_events` com `tenant_id`, `tenant_slug`,
   `channel_type = 'instagram'`, `external_conversation_id` estável por contato, `external_message_id` do
   Chatwoot (sem duplicar em reenvio), nome e @ do contato e os ids do Chatwoot em `raw_payload`.
6. **Espera de mensagens em pedaços.** Antes de responder, o fluxo espera a janela de agrupamento da empresa
   (`debounce_window_ms`). Se chegou mensagem mais nova do mesmo contato nesse tempo, esta execução não
   responde; a última responde considerando todas.
7. **Trava humana.** Mesmo comportamento do WhatsApp (*decisão do construtor*, porque o dono pediu "como no
   WhatsApp"; a regra do Telegram ignora ações do painel e não serve):
   - travam a IA: resposta da equipe (pelo painel ou direto no Chatwoot), pedido de humano
     (`[HUMANO_SOLICITADO]`), "Assumir" no painel e card movido para uma coluna humana;
   - liberam a IA: card devolvido para "Conversas IA" (`resume_ai`) e conversa encerrada ou reiniciada.
   Vale o evento mais recente entre os que travam e os que liberam. Com a IA travada, o evento fica marcado
   como `human_lock` e nada é enviado. O construtor confere no painel e no motor do WhatsApp os nomes exatos
   desses eventos.
8. **IA.** Prompt da empresa + histórico recente da conversa no Instagram → Gemini (modelo e limite diário
   da empresa). Se a resposta trouxer `[HUMANO_SOLICITADO]`, a marcação sai do texto e o evento fica com
   `handoff = true`.
9. **Resposta.** Enviada pela API do Chatwoot na conversa de origem e gravada no evento (`response_text`).
10. **Mensagem só com mídia** (foto, áudio, figurinha, resposta a story sem texto): gravada com a referência
    do anexo; a IA não responde e a conversa vai para a equipe (`handoff = true`).
11. **Falhas.** Erro no Gemini, no limite diário ou no Chatwoot: grava o erro no evento, não envia texto
    improvisado e deixa a conversa visível para a equipe (`handoff = true`).

### Resposta da equipe (roteador)

- `manual_reply` com `channel_type = 'instagram'`: confere tenant e membro como hoje, resolve o canal
  Instagram do tenant, envia pela API do Chatwoot na conversa guardada no último evento recebido daquele
  contato e grava `sender_type = 'agent'`, `service = 'manual_reply'` (card vai para "Com humano" e a IA
  para).
- Janela de 24 h: antes de enviar, o roteador confere a hora da última mensagem recebida do contato. Fora da
  janela, não envia e o painel mostra "O Instagram só permite responder até 24 h depois da última mensagem
  do cliente." (*Decisão do construtor:* o Chatwoot aceita a mensagem na hora e a recusa da Meta só aparece
  depois; conferir antes evita mostrar "enviado" no caso mais comum.)
- `close_conversation` continua só gravando o evento de encerramento; a conversa não é resolvida no
  Chatwoot (*decisão do construtor*: mantém a mesma conversa do Chatwoot para as respostas). A IA volta a
  responder na próxima mensagem do contato.

### Variáveis no n8n (nomes; valores nunca no chat)

- `CHATWOOT_BASE_URL`
- `CHATWOOT_API_TOKEN_NORIA` (token do usuário "Noria IA", só da conta da Noria)
- `INSTAGRAM_CHATWOOT_WEBHOOK_SECRET`

### Limitações conhecidas

- Falha de entrega que a Meta informa depois do envio (ex.: conta do contato bloqueou mensagens) não aparece
  no painel nesta versão: o evento fica como enviado. Acompanhar o status das mensagens (`message_updated`)
  fica para a versão dos clientes.

### Ligar e desligar

- Ligado: canal `instagram` da Noria com `status = 'active'` e robô ligado à caixa no Chatwoot.
- Desligar a IA do Instagram: `status` do canal diferente de `active`. As mensagens continuam gravadas e
  visíveis no painel; a IA não responde. O WhatsApp não é afetado.
- Rollback completo: desligar o robô no Chatwoot, desativar o workflow, remover `instagram` de
  `enabled_channels` e rodar o rollback da migração.

## Testes

- Unidade (`scripts/test_instagram_chatwoot_*.cjs`, Chatwoot e Gemini falsos): resolução do tenant e recusa
  de caixa desconhecida; webhook sem segredo recusado; eco ignorado; mensagem humana pelo Chatwoot grava
  `agent`; trava e liberação pelas ações do painel (assumir, coluna humana, `resume_ai`, encerramento);
  agrupamento de mensagens; `[HUMANO_SOLICITADO]` → `handoff`; só mídia → `handoff`; falha do Gemini e do
  Chatwoot; sem duplicar em reenvio; tokens fora das respostas e dos eventos.
- Roteador: envio manual para Instagram pelo Chatwoot; recusa fora da janela de 24 h sem chamar o Chatwoot;
  encerramento sem chamada ao Chatwoot; WhatsApp e Telegram inalterados (testes existentes do roteador).
- Painel: Broadcasts sem Instagram; `npm test` completo.
- Migração: teste SQL da trava entre tenants e da função de resolução.
- Local, antes de publicar: fluxo rodando no harness local contra o Chatwoot real com a conta testadora, com
  autorização do dono para mandar mensagens reais.

## Decisões do dono sobre as perguntas da revisão (02/12)

1. **Critério de pronto da primeira versão.** *Assumido, a confirmar:* pronta quando funcionar com as
   contas testadoras do app da Meta; o pedido de aprovação (verificação da empresa, política de privacidade
   publicada, vídeo do atendimento) corre em paralelo, assim que o fluxo funcionar. O código do fluxo é o
   mesmo nos dois casos.
2. **Teste local (aprovado pelo dono).** No teste local, o fluxo busca as mensagens novas no Chatwoot a cada
   poucos segundos e roda o mesmo código de produção (sem túnel e sem publicar); grava no Supabase de
   produção só na Noria, com autorização do dono na hora.

## O que fica para o construtor

- Formato exato do evento do Agent Bot do Chatwoot 4.13 e como distinguir mensagem do robô, do roteador e de
  pessoa na tela do Chatwoot (conferir no código-fonte ou numa chamada real).
- Como implementar a espera de agrupamento no n8n (nó Wait ou nova execução agendada) sem segurar
  execuções em excesso.
- Qual id usar como `external_conversation_id` estável (id do contato no Chatwoot ou id do Instagram), desde
  que não mude quando o Chatwoot abrir uma conversa nova para o mesmo contato.
- Contagem do limite diário do Gemini para o Instagram (mesmo limite da empresa).
- Formato do `external_id` do canal.
