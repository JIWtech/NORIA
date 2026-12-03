# Instagram dos clientes da Noria atendido pela IA, com o Chatwoot como ponte

Decisões do dono:
- 02/12: Chatwoot como peça fixa da Noria ("ok, pode seguir"); fluxo separado do motor do WhatsApp
  ("então montamos algo separado para o instagram"); teste local buscando as mensagens no Chatwoot ("2").
- 03/12: o foco é o cliente, não o Instagram da Noria ("o foco aqui é o cliente conectar ao instagram e ter as
  mensagens respondidas igual ao whatsapp"); a IA "responde com o prompt e o catálogo de cada cliente e
  aparece no painel e no Kanban".
- 03/12: o dono prefere evitar a Meta ao máximo. Sem a API oficial, o único caminho é o login não oficial, com
  risco alto de bloqueio da conta do cliente; com a API oficial, a Meta fica só do lado da Noria (um app,
  aprovado uma vez) e o cliente não faz nada na Meta. Este desenho segue a API oficial pelo Chatwoot.

## Intenção

Cada cliente da Noria conecta o próprio Instagram profissional pelo painel, como no ManyChat, e as mensagens do
direct passam a ser respondidas pela IA com o prompt e o catálogo da empresa, aparecendo no painel e no Kanban
como as do WhatsApp. O cliente não cria nada na Meta nem tem login no Chatwoot.

## Metas

- Cartão "Instagram" em Configurações, ao lado do WhatsApp: status, @ conectado, "Conectar Instagram" e
  "Desconectar". Só os papéis `owner` e `admin`, e só nas empresas com o Instagram liberado no plano
  (`settings.instagram_enabled = true`, ligado pela equipe da Noria). *Decisão do construtor:* até a Meta
  aprovar o app, um cliente comum que clicasse em "Conectar" ganharia uma conta no Chatwoot e um erro da Meta.
- Conectar: o cliente entra com a conta profissional do Instagram e autoriza. Nada mais.
- Mensagem no direct recebe resposta da IA com o prompt ativo e o catálogo da empresa.
- A conversa aparece em Conversas e no Kanban, com o ícone do Instagram, em tempo real.
- A equipe responde pelo painel; a IA para naquela conversa, como no WhatsApp.
- Desconectar ou desligar o Instagram de um cliente sem afetar o WhatsApp dele nem os outros clientes.

## Fora do escopo (primeira versão)

- Funções específicas do motor do WhatsApp: agendamento, follow-up, envio de foto do catálogo, áudio, políticas
  das EXT (ex.: visita ao showroom da Joyería, sinal do salão).
- Anexos enviados pela equipe no Instagram (o roteador já recusa anexo fora do WhatsApp).
- Campanhas para contatos do Instagram.
- Acompanhar falha de entrega informada pela Meta depois do envio.
- Importar mensagens anteriores à conexão.
- O que a Meta pede para aprovar o app (página de política de privacidade, instruções de exclusão de dados,
  vídeo): fica com o dono, fora deste plano.
- `n8n/code/broadcast_campaign_worker.js`: não é alterado; o painel deixa de oferecer o Instagram nas campanhas.

## Anti-metas (falha mesmo que funcione)

- Qualquer mudança no motor do WhatsApp (`n8n/sources/noria_core.js` e o workflow 3N5oN6sxtir9lFrA, exceto
  o roteador de comandos) ou no atendimento de WhatsApp de qualquer tenant.
- Mensagem, conta ou caixa do Chatwoot de um cliente chegar a outro tenant.
- A IA responder depois que a equipe assumiu, ou responder a cada pedaço de uma pergunta.
- A IA prometer o que o Instagram não faz aqui (mandar foto, agendar) ou informar preço fora do catálogo.
- Token do Chatwoot, da Meta ou do Supabase no navegador, no repositório, no banco ou no chat.
- Campanha para contatos do Instagram (a Meta só permite responder até 24 h depois da última mensagem do
  contato).

## Restrições

- Isolamento por tenant (AGENTS.md, regra 2): o tenant vem do cadastro do canal no Supabase, nunca da URL ou
  do corpo do webhook.
- Sem hardcode conversacional (regra 3): o que a IA diz vem do prompt e do catálogo da empresa. O código só
  acrescenta um aviso técnico do canal (o que ele faz e o limite de tamanho), igual para todos os tenants.
- Segredos só em variáveis de ambiente do n8n e do Chatwoot.
- Publicar workflow, alterar o Supabase de produção, aplicar migração e mandar mensagem real no Instagram só
  com autorização explícita do dono, a cada vez.
- Gemini real custa dinheiro: testes automatizados usam Gemini falso; testes reais são poucos e em sequência.
- Meta: um app da Noria. Enquanto ele estiver em modo de desenvolvimento, só contas cadastradas como
  testadoras conectam e são atendidas. Clientes reais dependem da aprovação do app (verificação da empresa
  pelo CNPJ, política de privacidade publicada, vídeo do atendimento). A conta do cliente precisa ser
  profissional (empresa ou criador).

## Abordagens consideradas

1. **Fluxo próprio no n8n, no modelo do Telegram (escolhida).** O escopo pedido (prompt, catálogo, painel e
   Kanban) cabe num fluxo separado; o motor do WhatsApp não é tocado. Troca: as funções específicas do
   WhatsApp não vêm junto, e há uma lógica de conversa paralela para manter.
2. **Motor do WhatsApp atendendo também o Instagram.** Necessário só se o Instagram precisar das funções
   específicas (agendamento, fotos, EXT). Descartada para esta versão: `whatsapp` fixo em ~45 consultas e
   envio direto pela Evolution; mexe no atendimento de todos os tenants.
3. **Robô do próprio Chatwoot.** Descartada: não usa o prompt nem o catálogo da empresa, e o atendimento
   ficaria fora do painel.
4. **Login não oficial no Instagram (sem a Meta).** Descartada: contra as regras do Instagram, bloqueio
   frequente das contas automatizadas a partir de servidores e bibliotecas que quebram a cada atualização.

## Como funciona hoje (o que o desenho aproveita)

- **Banco multicanal.** `channels` tem `type`, `external_id`, `config` e `status`; o WhatsApp tem trava contra
  instância de dois tenants e uma função de resolução só para `service_role`
  (`20261127145455_channel_instance_isolation.sql`).
- **Painel.** Lê `channel_events` agrupado por `(channel_type, external_conversation_id)`
  (`conversation_latest_events_light`) e escuta o Realtime de `channel_events`. Já tem filtro, ícone e chip do
  Instagram em Conversas e no Kanban, mostrados quando `instagram` está em `settings.enabled_channels`. A
  coluna do card vem do último evento (`app/src/services/kanban/cardRouting.js`).
- **Cartão do WhatsApp** (`app/src/features/integrations/components/WhatsAppConnectionCard.jsx`, comandos
  `whatsapp_*` no roteador): modelo de cartão, de consulta de status a cada 3 s, de papéis e de mensagens de
  erro amigáveis.
- **Precedente de fluxo separado:** `n8n/code/telegram_multitenant_process.js` (histórico, trava humana,
  fronteira de conversa encerrada, Gemini, `[HUMANO_SOLICITADO]`). Modelo de estrutura, não código a copiar:
  ele pega o tenant da URL.
- **Envio manual** (`n8n/code/command_router.js`): já aceita `channel_type = 'instagram'`, mas envia pela Graph
  API com `INSTAGRAM_PAGE_ACCESS_TOKEN_<SLUG>`. Esse caminho muda para o Chatwoot.
- **Chatwoot 4.13.0** em `https://auton8n-chatwoot.tplv5d.easypanel.host` (conferido no código-fonte):
  - A caixa do Instagram é criada pelo login empresarial do Instagram. `POST /api/v1/accounts/:id/instagram/authorization`
    (usuário administrador da conta) devolve a URL em JSON; o `state` vale 15 minutos; o callback não exige
    login no Chatwoot; conta do Instagram já conectada só atualiza o token.
  - A Platform API (token de uma Platform App) cria conta, usuário, vínculo do usuário à conta como
    administrador e agent bot global (sem conta, ligável a caixa de qualquer conta), e devolve o
    `access_token` do usuário em `GET /platform/api/v1/users/:id`. Ela só enxerga o que ela mesma criou e não
    lista caixas nem mensagens: isso exige o token de um usuário da conta.
  - `POST /api/v1/accounts/:id/inboxes/:inbox_id/set_agent_bot` liga o robô à caixa (usuário administrador).

## Desenho

### Peças

1. **Meta (Noria, uma vez).** App da Noria com o login empresarial do Instagram; webhook e callback apontando
   para o Chatwoot; `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` e `INSTAGRAM_VERIFY_TOKEN` nos serviços
   `chatwoot` e `chatwoot-sidekiq`; pedido de aprovação quando o fluxo estiver funcionando.
2. **Chatwoot (Noria, uma vez).** Uma Platform App criada no painel de super administrador; o token dela vai
   para o n8n. Um agent bot global, criado uma vez pela Platform API, com a URL do webhook do n8n (com o
   segredo).
3. **Chatwoot (por cliente, automático na primeira conexão).** Uma conta do Chatwoot e um usuário "Noria IA",
   administrador só dessa conta, criados pelo roteador com a Platform API.
4. **Supabase.** Um canal `type = 'instagram'` por tenant em `channels`. `config` guarda só ids e dados
   públicos: `chatwoot_account_id`, `chatwoot_user_id`, `chatwoot_inbox_id`, `instagram_username`,
   `instagram_id`. Nenhum token no banco: o token do usuário "Noria IA" de cada conta é lido na Platform API na
   hora do uso (*decisão do construtor*: evita guardar segredo por cliente no banco ou criar variável de
   ambiente a cada cliente).
5. **Migração.** Trava para que uma conta ou caixa do Chatwoot não pertença a dois tenants (como a do
   WhatsApp), no máximo um canal `instagram` por tenant, e função só para `service_role` que resolve o canal a
   partir de `(conta, caixa)`. Com rollback. Em 03/12 nenhum tenant de produção tinha canal ou evento de
   Instagram, então não há dado antigo para migrar.
6. **Roteador de comandos** (`n8n/code/command_router.js`): comandos `instagram_connection_status`,
   `instagram_connect` e `instagram_disconnect` (recusados se `settings.instagram_enabled` não for `true`);
   envio manual para `instagram` pelo Chatwoot. O envio antigo pela Graph API (`sendInstagram`,
   `INSTAGRAM_PAGE_ACCESS_TOKEN_<SLUG>`) sai: nenhum tenant o usa.
7. **Fluxo novo no n8n: "NORIA - Instagram (Chatwoot)".** Código em `n8n/code/instagram_chatwoot_process.js`,
   gerador em `scripts/build_instagram_chatwoot_workflow.cjs`, workflow em `n8n/workflows/`.
8. **Painel.** Cartão "Instagram" em Configurações, ao lado do WhatsApp, só com `settings.instagram_enabled`.
   Broadcasts não oferece Instagram como canal de campanha.

### Conectar

1. O cliente (owner ou admin) clica em "Conectar Instagram".
2. `instagram_connect`: se o tenant ainda não tem conta no Chatwoot, cria conta, usuário "Noria IA" e vínculo
   de administrador pela Platform API e grava o canal `instagram` com `status = 'pending'`. Se já tem, reusa
   (idempotente; dois cliques seguidos não criam duas contas).
3. Pede ao Chatwoot a URL de autorização do Instagram com o token do usuário "Noria IA" e devolve ao painel.
4. O painel abre a URL em outra aba. O cliente entra com a conta profissional e autoriza. Ao final, o Chatwoot
   mostra uma tela própria; o cartão avisa "Depois de autorizar, pode fechar a aba do Instagram".
5. Com a aba aberta, o cartão consulta `instagram_connection_status` a cada 3 s. Quando a caixa do Instagram
   aparece na conta, o roteador liga o robô global a ela, grava caixa, @ e id do Instagram no canal, muda o
   canal para `active` e inclui `instagram` em `enabled_channels`. O cartão mostra "Conectado" e o @.
6. Reconectar (token vencido ou revogado): mesmo botão; o Chatwoot atualiza a caixa existente.
7. A mesma conta do Instagram não pode ficar ligada a dois tenants: o roteador recusa com mensagem amigável.

### Desconectar

- Confirmação no cartão ("A IA deixa de responder o direct deste Instagram até ele ser conectado de novo.").
- `instagram_disconnect` apaga a caixa no Chatwoot e muda o canal para `inactive`. O histórico continua no
  painel; `instagram` continua em `enabled_channels` para o filtro seguir mostrando as conversas antigas.

### Recebimento (fluxo novo)

1. O robô global chama o webhook do n8n com `message_created`.
2. **Autenticidade.** O webhook só aceita requisições com o segredo. Texto, remetente e conversa são
   conferidos na API do Chatwoot com o token do usuário "Noria IA" da conta.
3. **Tenant.** `(conta, caixa)` → função de resolução → tenant e canal. Canal inexistente ou de tenant
   inativo: grava no log de execução e não responde. Canal não `active` ou IA da empresa pausada
   (`settings.ai_enabled = false`): grava a mensagem e não responde (*decisão do construtor*: quem pausa a IA
   espera que ela pare em todos os canais).
4. **Filtro.** Só mensagens recebidas do contato disparam a IA. As enviadas pelo usuário "Noria IA" (IA e
   roteador) são ignoradas. Mensagem enviada por alguém direto no Chatwoot vira resposta humana.
5. **Gravação.** Toda mensagem recebida vira evento em `channel_events` com `tenant_id`, `tenant_slug`,
   `channel_type = 'instagram'`, `external_conversation_id` estável por contato, `external_message_id` do
   Chatwoot (sem duplicar em reenvio), nome e @ do contato e ids do Chatwoot em `raw_payload`.
6. **Agrupamento.** Espera a janela da empresa (`debounce_window_ms`); se chegou mensagem mais nova do mesmo
   contato, esta execução não responde.
7. **Trava humana**, igual ao WhatsApp (*decisão do construtor*): travam a resposta da equipe (painel ou
   Chatwoot), `[HUMANO_SOLICITADO]`, "Assumir" e card movido para coluna humana; liberam o card devolvido para
   "Conversas IA" (`resume_ai`) e a conversa encerrada ou reiniciada. Vale o mais recente. Travada, o evento
   fica `human_lock` e nada é enviado.
8. **IA.** Prompt ativo da empresa + catálogo da empresa (mesma fonte que o WhatsApp usa para responder em
   texto) + histórico recente → Gemini com o modelo e o limite diário da empresa. Um aviso técnico do canal,
   igual para todos, diz que no Instagram a resposta é só texto, sem fotos e sem agendamento, e que, quando a
   pessoa pedir algo assim ou quiser falar com alguém, a resposta termina com `[HUMANO_SOLICITADO]`
   (*decisão do construtor*: os prompts escritos para o WhatsApp não prometem o que o canal não faz, e a
   passagem para a equipe funciona mesmo nos prompts que não usam a marcação; é contrato do canal, não regra
   comercial). A marcação sai do texto e marca `handoff = true`.
9. **Resposta** pelo Chatwoot na conversa de origem, respeitando o limite de 1000 caracteres por mensagem do
   Instagram, e gravada no evento.
10. **Só mídia** (foto, áudio, figurinha, resposta a story sem texto): gravada com a referência do anexo; a IA
    não responde; `handoff = true`.
11. **Falhas** (Gemini, limite diário, Chatwoot): grava o erro, não envia texto improvisado, `handoff = true`.

### Resposta da equipe (roteador)

- `manual_reply` com `channel_type = 'instagram'`: confere tenant e membro como hoje; resolve o canal Instagram
  do tenant; confere a janela de 24 h pela última mensagem recebida do contato (fora dela, não envia e mostra
  "O Instagram só permite responder até 24 h depois da última mensagem do cliente."); envia pelo Chatwoot e
  grava `sender_type = 'agent'`, `service = 'manual_reply'`.
- `close_conversation` só grava o evento de encerramento; a conversa não é resolvida no Chatwoot.

### Variáveis no n8n (nomes; valores nunca no chat)

- `CHATWOOT_BASE_URL`
- `CHATWOOT_PLATFORM_TOKEN` (Platform App)
- `CHATWOOT_AGENT_BOT_ID` (robô global; não é segredo)
- `INSTAGRAM_CHATWOOT_WEBHOOK_SECRET`

### Ligar e desligar

- Por cliente: canal `instagram` com `status = 'active'` e IA da empresa ligada. Fora disso: mensagens
  gravadas, IA calada.
- Liberar o cartão para um cliente: `settings.instagram_enabled = true` (alteração em produção, com
  autorização).
- Geral: desativar o workflow ou desligar o robô global no Chatwoot.
- Rollback: desativar o workflow, desconectar os canais, remover o envio pelo Chatwoot do roteador e rodar o
  rollback da migração.

## Limitações conhecidas

- Até a Meta aprovar o app, só contas testadoras conectam.
- Ao fim da autorização, o cliente vê uma tela do Chatwoot e precisa fechar a aba.
- Falha de entrega informada pela Meta depois do envio não aparece no painel.
- O token do Platform App alcança todas as contas que a Noria criou no Chatwoot; fica só no n8n.

## Testes

- Roteador (`scripts/test_instagram_connection_commands.cjs`, Chatwoot falso): papéis; empresa sem
  `instagram_enabled` recusada; primeira conexão cria
  conta, usuário e vínculo uma vez só (idempotente); URL de autorização devolvida; status pendente →
  conectado liga o robô e grava o canal; Instagram já ligado a outro tenant recusado; desconectar; Chatwoot
  fora do ar vira mensagem amigável; nenhum token na resposta.
- Envio manual para Instagram pelo Chatwoot; recusa fora da janela de 24 h sem chamar o Chatwoot;
  encerramento sem chamar o Chatwoot; WhatsApp e Telegram inalterados (testes existentes).
- Fluxo (`scripts/test_instagram_chatwoot_*.cjs`, Chatwoot e Gemini falsos): resolução do tenant e recusa de
  caixa desconhecida; webhook sem segredo recusado; eco ignorado; mensagem pelo Chatwoot grava `agent`; trava e
  liberação pelas ações do painel; agrupamento; `[HUMANO_SOLICITADO]`; só mídia; falhas; sem duplicar; limite
  de 1000 caracteres; aviso do canal no prompt; tokens fora das respostas e dos eventos.
- Painel: cartão do Instagram (estados, botões, papéis); Broadcasts sem Instagram; `npm test` completo.
- Migração: teste SQL da trava entre tenants e da função de resolução.
- Local (aprovado pelo dono): o fluxo busca as mensagens novas no Chatwoot a cada poucos segundos e roda o
  mesmo código de produção, sem túnel e sem publicar; grava no Supabase de produção só no tenant `noria`
  (IA ligada em 03/12), com autorização do dono na hora. O isolamento entre tenants é provado nos testes
  automatizados (roteador, fluxo e SQL), sem precisar de um segundo tenant real.

## Pré-requisitos do dono (antes do teste local)

- App da Noria na Meta com o login empresarial do Instagram, webhook e callback apontando para o Chatwoot, e
  uma conta profissional do Instagram cadastrada como testadora.
- `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` e `INSTAGRAM_VERIFY_TOKEN` nos serviços `chatwoot` e
  `chatwoot-sidekiq`.
- Platform App criada no painel de super administrador do Chatwoot; token no `.env` local e, na publicação,
  no n8n.

## Critério de pronto

- *Assumido, a confirmar pelo dono:* pronta quando o teste local passar com uma conta testadora (conectar pelo
  cartão, receber e responder no direct, aparecer no painel e no Kanban, equipe assumir e responder). O
  caminho pelo webhook do robô é construído e coberto pelos testes automatizados.
- Publicar (roteador no workflow 3N5oN6sxtir9lFrA, fluxo novo, criação do robô global, migração e liberação
  da Noria) é um passo seguinte, com autorização do dono a cada item.
- O pedido de aprovação à Meta corre em paralelo, assim que o fluxo funcionar.

## O que fica para o construtor

- Formato do evento do agent bot no Chatwoot 4.13 e como distinguir mensagem do contato, do "Noria IA" e de
  pessoa na tela do Chatwoot.
- Implementação do agrupamento no n8n sem segurar execuções em excesso.
- `external_conversation_id` estável por contato (não pode mudar quando o Chatwoot abrir conversa nova).
- Contagem do limite diário do Gemini do Instagram (mesmo limite da empresa).
- Formato do `external_id` do canal e nomes exatos dos eventos de "Assumir", coluna humana e `resume_ai`.
- Fonte do catálogo por tenant (a mesma que o WhatsApp usa para responder em texto).
- Se apagar a caixa no Chatwoot cancela a assinatura do webhook na Meta.
- Onde fica a criação única do robô global (script de configuração em `scripts/`, rodado com autorização).
