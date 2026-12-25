# Limpeza de duplicações e respostas da IA (25/12/2026)

Origem: mapa feito por 10 agentes em 24/12, com os achados principais conferidos no código e no banco. Só a lista de conversas foi para produção; o resto é local.

## Respostas da IA: corrigido e testado

Uma mensagem no Gemini real por situação, com a cópia do que está no ar.

| Situação | Correção | Resultado |
| --- | --- | --- |
| I&C e Arte Bronze: dois preços na mesma frase | `price_guard.cjs`: cada valor vale para o serviço citado logo antes dele; valor trocado continua recusado | os dois preços saíram certos nos dois salões |
| Arte Bronze e Rharo: quem já faltou ficava travado por uma regra de sinal que só existe no I&C | `conversation_adapter.cjs`: com `deposit_after_availability` ligado (sinal de todos), a trava não se aplica | pedido registrado direto (Arte Bronze) |
| Rharo: prompt mandava sugerir horário e o motor proíbe | prompt v29, só a linha das 15h | informou a preferência das 15h sem prometer vaga |
| Rharo: a IA não se apresentava como Celina | só o prompt (v29) não bastou: falhou em 2 de 6 rodadas. `conversation_adapter.cjs`: na primeira resposta, o revisor copia a apresentação que as regras pedem e o código a encaixa se faltar | com o rascunho que falhou, saiu "Boa noite! Sou a Celina…"; I&C e Arte Bronze conferidos |
| Rharo: horário antigo na coluna `business_hours` | proposta `clients/rharo/04`, já existente | terça até 19h e sábado até 15h |
| NB Bronze: prompt descrevia o sistema antigo | proposta `clients/clinica_nubia_oficial/08` (v12), já existente | duas respostas certas |
| NB Bronze: duas listas do Bronze de Sol | sem mudança: com a mensagem aprovada `solar_itens`, só ela chega à cliente | foi só a lista aprovada |
| NB Bronze: pedido para 19h | sem mudança: nenhum agendamento começa depois das 18h, mas a sessão pode terminar depois (João, 25/12) | ofereceu 16h e 17h30 |

## Limpeza local: feito

- `n8n/code/whatsapp_sales.js` (cópia gerada do motor, 8.490 linhas): os testes leem as funções direto de `noria_core.js`.
- Simuladores antigos da Joyería e da NB Bronze: o comando único `scripts/simulador/simular_tenant.cjs` já atende os dois.
- `scripts/test_noria_dynamic_routing.cjs` testava uma cópia dele mesmo; o caso "empresa sem política" agora usa o roteador real em `test_retail_routing.cjs`.
- Estilos de telas que não existem mais: `styles.css`, quase todo o `dashboard-table.css` e os cartões antigos de `agents.css`.
- Segunda rodada de estilos: cerca de 2.800 linhas em 18 arquivos do painel, a maior parte em `dashboard.css`, `dashboard-responsive.css`, `modals.css` e `kanban.css`. As regras que ficaram têm o mesmo conteúdo e a mesma ordem de antes (comparação automática com o commit anterior).
- Fluxo antigo do Instagram, `docker-compose.local.yml` e `p1_correction.patch`, sem nenhuma referência. Continuam no histórico do Git.

Validação: painel 1.146 testes e compilação sem erro; motor e banco 1.938 testes, 0 falhas. Dashboard, Kanban, Disparos, Agendamentos, Financeiro e Configurações foram abertos em 1440 px (e, menos o Financeiro, também em 390 px): nenhuma classe removida em uso e sem rolagem lateral. Conversas não foi aberta, porque marca a primeira conversa como lida.

## Lista de conversas lenta: aplicado em produção em 25/12

A consulta passou de 8 s e falhou (1 em 20 em 24 horas). Com a autorização do João, foi aplicada a migração `20261225050946_conversation_latest_events_light_indice`. Resultado idêntico (936 conversas da NB Bronze, mesmo resumo). No banco, 0,16 s na repetição e cerca de 3 s na primeira leitura; no painel logado, de 0,7 a 1,3 s em três recargas. Volta: rodar de novo a migração `20261119143447`.

**Por que a primeira leitura leva cerca de 3 s:** é a primeira leitura da tabela de mensagens depois de cerca de um minuto sem uso, com ou sem a função.

| Medição (25/12, 05:33 a 05:34 UTC) | Tempo |
| --- | --- |
| Função, cinco vezes seguidas | 2.974, 142, 166, 155 e 167 ms |
| Função em conexões novas, logo depois | 280 e 161 ms: não é a conexão |
| Conta pura de processador, 40 vezes | 62 a 80 ms: não é o processador |
| Após 1 min parado, leitura simples das mensagens, sem a função | 2.834 ms |
| Função logo em seguida | 193 e 142 ms |

O Postgres não registrou leitura de disco. A explicação provável, ainda não provada, é falta de memória no servidor: parado, o sistema manda parte da memória do banco para o disco. O gráfico de memória e swap no painel do Supabase confirma ou descarta.

## O que falta

1. **Produção, com autorização:** publicar os três salões; aplicar `rharo/04`, o prompt v29 do Rharo e o v12 da NB Bronze. Antes de voltar a NB Bronze para a V1, desfazer o v12.
2. **Primeira leitura lenta:** conferir memória e swap no Supabase; se confirmar, decidir sobre um servidor com mais memória.
3. **Banco:** cópias antigas de prompt e permissões repetidas (`permissoes_politicas_e_indices.sql`), com backup antes.
4. **Roteador:** robô antigo, por último.

Volta: `git revert` do commit correspondente; nos workflows, republicar a versão anterior; nos prompts, `node scripts/prompt_sql.cjs <cliente> --desfazer`.
