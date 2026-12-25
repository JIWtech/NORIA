# Banco, código e testes: diagnóstico e plano (24/12/2026)

Levantamento só de leitura no banco de produção, mais testes locais. Nada foi aplicado no banco nem publicado. Cada etapa que toca produção exige autorização explícita.

## Andamento (24/12, noite)

Os quatro prompts novos estão em produção desde 24/12 às 22h25. O resto abaixo está só no `dev` local: nada publicado no n8n nem enviado ao GitHub.

| # | Situação |
| --- | --- |
| 1 | **Pronto.** O painel compilado com o Vite novo é idêntico, byte a byte, ao anterior |
| 2 e 5 | **SQL pronto e testado:** `permissoes_politicas_e_indices.sql`. O dono também deixa de gravar em `tenants`, o que protege o slug |
| 3 | **Código pronto, falta publicar o roteador.** Instância sem cadastro para em `NORIA_CHANNEL_UNKNOWN` |
| 4 | **Código pronto** (mesma publicação) e **SQL pronto:** `unir_contatos_repetidos.sql`, para NB Bronze, I&C e Arte Bronze. Aplicar o SQL só depois da publicação |
| 6 | **Prazo decidido: 3 meses para fotos e áudios.** `scripts/limpar_midias_antigas.cjs` pronto e testado, nunca executado para apagar. Hoje só 3 arquivos passaram do prazo; os de outubro vencem em janeiro. Vídeos (1.808 MB, o maior volume) e documentos não entram |
| 7 | **SQL pronto:** `arquivar_tabelas_sem_uso.sql`. Em vez de apagar, tira as 12 tabelas da API, com volta simples. **Histórico:** 51 dos 75 registros da produção têm o mesmo SQL no repositório; o resto está em `supabase/migrations/HISTORICO.md` |
| 8 | **Pronto.** Os 7 testes foram atualizados e voltaram à suíte. Os casos que cobram do CORE decisões que hoje são da EXT ficam pendentes, com o motivo escrito |
| 9 | **Pronto:** `.github/workflows/testes.yml`, lint do painel e a mesma trava nos quatro publicadores. Só começa a rodar depois do envio ao GitHub |

### Prompts de 7 a 8 mil caracteres

Saiu dos prompts o que era repetido entre seções e o que o motor já instrui (cumprimento da hora, data de hoje, formato das tags, uma pergunta por vez). As regras de negócio ficaram.

Aplicados em produção em 24/12/2026 às 22h25, com autorização do João, e conferidos por MD5 no banco. O texto anterior de cada um está em `settings.prompt_rollback` e em arquivo: Arte Bronze `system_prompt_v3_9_2.txt`, I&C `system_prompt_v22.txt`, Joyería `system_prompt_no_ar_2026-12-24.txt` e Rharo `system_prompt_v27.txt`. Nenhuma conversa real tinha passado pelos textos novos no momento da troca.

| Cliente | No ar | Novo | Arquivo |
| --- | --- | --- | --- |
| Arte Bronze | 13.501 | 8.353 | `clients/arte_bronze/prompts/system_prompt_v4_0.txt` |
| I&C Salon | 9.372 | 7.075 | `clients/ic_saloon/prompts/system_prompt_v24.txt` |
| Joyería | 9.131 | 7.001 | `clients/joyeria/prompts/system_prompt_v4.txt` |
| Rharo | 12.746 | 8.360 | `clients/rharo/prompts/system_prompt_v28.txt` |

- **Gemini real:** 41 situações diferentes (14 na Arte Bronze, 11 no I&C, 9 na Joyería e 7 no Rharo), no máximo 3 rodadas do texto novo por situação. Os casos duvidosos também rodaram com o prompt do ar. O corte tinha piorado seis casos (saudação, imagem da montagem, "atende homem", gestante, aviso de confirmação e venda de produto); os seis foram corrigidos e repetidos. Os demais não foram repetidos depois dos últimos ajustes.
- **Preço do corte no Rharo (corrigido no prompt):** com os dois cortes na mesma frase, a conferência de preços (`price_guard.cjs`) recusa o valor e a IA reescreve até passar do teto de chamadas. Um serviço por linha, com o nome do catálogo, é aceito. O prompt do ar tem o mesmo defeito.
- **Gestante na Arte Bronze (corrigido):** a resposta diz só que gestante não faz bronze e que a única opção é a Intensificação.
- **Comparação com as respostas reais de produção (05 a 24/12):** achou uma perda do corte, a imagem de aviso ao remarcar (12 envios desde 18/12), já devolvida ao prompt. As três correções passaram com uma mensagem cada. A Joyería não tem conversa real desde 14/12, antes do prompt que está no ar; a comparação dela é com o prompt anterior. Não há exemplo real de cartão com desconto, unha em gel e preço de progressiva (I&C) nem do corte com os preços atuais (Rharo).
- **Aplicar e desfazer:** `node scripts/prompt_sql.cjs <cliente>` e `--desfazer`. O SQL trava se o prompt no ar tiver mudado. Os horários de fim de ano continuam no prompt da Arte Bronze e do I&C e devem sair depois de 01/01/2027.
- As propostas 26 (Arte Bronze, reprovada) e 34 (I&C, superada) foram removidas.

**Limites:**

- No GitHub, 25 arquivos de teste não rodam, porque leem os workflows exportados, que ficam fora do git. Eles continuam obrigatórios na publicação.
- Os 380 pares da Arte Bronze entre agenda importada e WhatsApp ficam como estão: o motor já os reconhece pelo telefone. A correção evita pares novos.
- `publish_nubia_v2.cjs` lê um export que não existe mais e não funciona hoje.

**Volta:** código, reverter o commit; roteador, reativar a versão ativa registrada antes de publicar; banco, o arquivo `_rollback` de cada proposta.

## Resumo

- **Gravação de mensagens:** funciona. Nos 90.524 eventos não há registro sem cliente, sem identificador da mensagem ou com cliente trocado.
- **Isolamento:** RLS ligada em todas as tabelas. O achado crítico de 27/11 (C1, um usuário derrubar o WhatsApp de outro) está corrigido em produção: usuário logado não insere nem altera `channels`, e há trava contra instância repetida.
- **Mais urgente:** o Vite instalado tem falha crítica, e `npm run dev` abre o painel para a rede (item 1).
- **Dívida principal:** tabelas do modelo antigo, políticas repetidas, permissões largas demais e falta de prazo de guarda para eventos e mídias.

## Banco

### Tabelas vazias (29)

| Situação | Tabelas |
| --- | --- |
| Modelo antigo, sem uso no painel, no motor nem em função | `automation_rules`, `automation_executions`, `conversation_events`, `conversation_tags`, `funnels`, `funnel_stages`, `integration_health`, `kanban_cards`, `messages`, `opportunities`, `tags`, `teams` |
| Modelo antigo, mas ainda citadas | `conversations` (função do dashboard e chaves de outras tabelas), `users` (políticas antigas), `ai_knowledge_documents` (`match_ai_knowledge`), `ai_usage_daily` (`consume_ai_usage`) |
| Recurso atual, ainda sem dados: **manter** | `appointment_message_jobs`, `broadcast_channel_pacing`, `broadcast_opt_outs`, `conversation_turn_review_consumers`, `conversation_turn_suppression_authorizations`, `gemini_rate_control_*` (3), `tenant_finance_*` (2), `whatsapp_catalog_products` |
| Gênesis, parada: **manter** | `noria_genesis_followup_review`, `noria_genesis_followup_send_reservations` |

As mensagens ficam em `channel_events`. `messages` e `conversations` são do desenho original e estão vazias.

### Repetições

- **Contatos:** 442 telefones com mais de um cadastro. Na Arte Bronze são 378: a lista importada em 09/12 entrou sem `external_handle`, e `whatsapp_sync_contact.js` só procura por ele. Quando a pessoa escreve, nasce outro cadastro. O motor já reconhece o cliente pelo telefone; o efeito é duplicidade no painel. Nos outros clientes a causa provável é corrida: duas mensagens ao mesmo tempo, sem trava única no banco.
- **Índices idênticos:** um par em `tenant_settings`, `kanban_columns`, `automation_rules` e `funnel_stages`.
- **Políticas repetidas:** 29 avisos. As baseadas em `users` hoje não liberam nada, porque a tabela está vazia. Mas um membro pode criar a própria linha nela e, depois de sair da equipe, continuar lendo contatos e conversas daquele cliente. Não alcança outros clientes. Corrigido na proposta do item 2.
- **Migrações:** várias das numeradas de 014 a 028 não constam no histórico do banco, e outras constam com data diferente. Recriar o banco só pelo repositório não reproduz a produção.

### Segurança

| Ponto | Situação |
| --- | --- |
| `operator` altera `tenant_settings` (prompt e regras) | Permitido pela política. Hoje só há `owner` cadastrado, então o risco é futuro |
| Dono altera o próprio `tenants.slug` | Permitido. O histórico é lido por slug: um slug liberado poderia ser assumido por outro |
| Campanhas e agendamentos com escrita direta | Permitido no próprio tenant, sem passar pelas RPCs |
| `anon` com permissão de escrita em 32 tabelas | Só a RLS barra. Retirar como segunda proteção |
| Instância desconhecida cai no tenant padrão | `whatsapp_normalize_entry.js` ainda usa o padrão do ambiente quando nenhum canal casa |
| Bucket `Noria Disparos` | Público e sem limite de tamanho; tem 1 arquivo |
| Funções `SECURITY DEFINER` | 36 acessíveis a usuário logado, com `search_path` fixo e checagem de participação |

### Volume

- `channel_events` tem 178 MB e recebeu 40.661 linhas em dezembro. Cerca de 8.800 são marcadores internos (`noria_pipeline_pin`), sem texto.
- O armazenamento de mídias (`channel-media`) tem 3 GB e cresceu 1,3 GB em dezembro. Não há rotina de limpeza.
- 32 políticas recalculam o usuário a cada linha. O Supabase recomenda trocar por `(select auth.uid())`.

### Filas

- 153 conversas da fila estão em `review` ou `uncertain` desde outubro; 107 são da Gênesis. Nas 18 dos últimos 7 dias em que a última mensagem é do cliente, quem conversava antes era a equipe: não são clientes esquecidos pela IA.
- 85 erros técnicos registrados nos últimos 10 dias, 67 deles na Arte Bronze; o último é de 22/12. O tratamento está em [publicação das correções](../publicacao_correcoes_ia_2026-12-21.md).
- 1 follow-up parado em `processing` desde 21/10.

## Código e testes

- **Testes fora da suíte:** eram 31. Com a rede bloqueada e sem chaves, 17 passam e entraram na suíte, junto com outros 3 que nem estavam na lista. Sobram 14, cada um com o motivo em `scripts/lib/release_tests.cjs`. O onboarding da Gênesis também fica fora: depende de uma pasta temporária.
- **Suíte de release com os novos testes:** 1.860 aprovados, 0 falhas, 21 pulados.
- **Outras suítes verdes:** simulador (71 aprovados, 1 pulado) e vigia (495 aprovados). Nenhuma suíte roda sozinha: não há integração contínua.
- **Arquivos idênticos:** duas fotos da Joyería (páginas 19 e 20) e um relatório de simulação. `noria_core.js` e `whatsapp_conversation_core.generated.js` são fonte e arquivo gerado, não cópia manual.
- **Scripts sem nenhuma referência:** `scripts/homolog/{name_proof_real_check,purchase_policy_checks,trade_in_handoff_checks}.cjs` (Gênesis) e `scripts/sync_owner_saved_contacts.cjs`.
- **Segredos:** nenhum padrão de chave encontrado no git. Sem `dangerouslySetInnerHTML` nem `eval` no painel e no motor.
- **Boas práticas em falta:** sem lint, `noria_core.js` com 16 mil linhas, dados de exemplo de um cliente no pacote do painel (`mockData.js`), nomes de tenants fixos na entrada e no roteador, e só um dos quatro publicadores exige `NORIA_PUBLISH_AUTHORIZED`.

## Plano

| # | O que fazer | Risco | Como provar | Como voltar |
| --- | --- | --- | --- | --- |
| 1 | Atualizar Vite 6.4.5 → 6.4.6 e semver 6.3.1 → 6.3.2; deixar `dev` só no próprio computador, com um comando à parte para abrir na rede | Baixo | `npm audit` limpo, `npm test`, build e painel abrindo | Reverter o commit |
| 2 | Tirar de `anon` as permissões nas tabelas; restringir `tenant_settings` a dono e administrador; proteger `tenants.slug` | Médio | PGlite com cada papel; login e telas do painel | SQL de volta com as permissões atuais |
| 3 | Recusar instância desconhecida, em vez de usar o tenant padrão | Médio (exige publicar) | Teste que falha antes; instâncias em uso conferidas | Versão anterior do workflow |
| 4 | Contatos: ao receber mensagem, aproveitar o cadastro com o mesmo telefone e sem identificador; depois unir os repetidos; por fim, índice único | Médio | Teste do caso importado e da corrida; contagem antes e depois | Cópia dos cadastros unidos em `audit_logs` |
| 5 | Apagar políticas mortas e índices idênticos; trocar para `(select auth.uid())` | Médio | Mesmos acessos antes e depois, por papel; avisos do Supabase caem | SQL de volta |
| 6 | Prazo de guarda para mídias e marcadores internos | Alto (apaga dados) | Contagem prévia e aprovação da lista | Não há volta: exige cópia antes |
| 7 | Alinhar o histórico de migrações e só então remover as 12 tabelas antigas sem uso | Alto | Banco novo criado do zero igual à produção | Estrutura guardada na migração |
| 8 | Triar os 7 testes vermelhos; `test_ad_campaign_turn.cjs` deixa de ler o `.env` e só chama o Gemini com permissão explícita | Baixo | Suíte verde | Reverter o commit |
| 9 | Suíte automática a cada envio, lint, trava igual nos publicadores | Baixo | Execução verde | Remover a configuração |

Ordem: 1, 2, 3 e 4 primeiro. O item 5 vai junto com o 2 se a janela permitir. O 6 e o 7 dependem de decisão.

**Decisões do responsável:** por quanto tempo guardar fotos e áudios dos clientes (6) e se as tabelas antigas podem sair (7).

## Fontes

- Supabase: [proteger a API](https://supabase.com/docs/guides/api/securing-your-api.md), [desempenho da RLS](https://supabase.com/docs/guides/troubleshooting/rls-performance-and-best-practices-Z5Jjwv) e [consultores](https://supabase.com/docs/guides/observability/advisors?lint=0003_auth_rls_initplan).
- Vite: [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7), falha explorada em ataques reais segundo [este relato](https://smartscope.blog/en/blog/vite-cve-2026-140097-exploited-dev-server-flaw-2026/).
