# Documentação do NORIA / Mag.IA

Mapa de toda a documentação do repositório. Antes de criar um documento novo, procure aqui o que já trata do assunto e atualize esse documento.

## Como a pasta está organizada

| Pasta | O que guarda |
| --- | --- |
| [architecture/](architecture/) | Contratos e decisões de arquitetura em vigor |
| [operations/guias/](operations/guias/) | Runbooks e funcionamento atual: ambiente, publicação, tenants, conversas, follow-ups |
| [operations/planos/](operations/planos/) | Planos de novembro e dezembro de 2026 |
| [operations/auditorias/](operations/auditorias/) | Auditorias, investigações e análises de conversas |
| [operations/correcoes/](operations/correcoes/) | Incidentes, correções e refatorações, com evidência e rollback |
| [operations/](operations/) (raiz) | Documentos citados por código, SQL, testes ou pelo vigia. Ficam nesse caminho para não quebrar as referências |
| [archive/](archive/) | Registros encerrados e retratos substituídos, por período |
| [escopo_clientes/](escopo_clientes/) | Material de escopo enviado pelos clientes |

Planos e especificações feitos com o fluxo superpowers ficam em [superpowers/](superpowers/). A documentação de cada tenant fica em `clients/<tenant>/`.

## Começar por aqui

- [Estrutura atual: arquitetura, workflows, banco e tenants (21/11/2026)](../.agents/context/estrutura-atual-2026-11-21.md)
- [Regras para agentes](../AGENTS.md), [guia de referências](../.agents/README.md) e [regras CORE × EXT](../.agents/rules/anti-hardcode-core-ext.md)
- [Ambiente local](operations/guias/local_runbook.md)
- [Fluxo de versionamento](operations/guias/versioning_workflow.md)
- [Checklist de publicação](operations/guias/production_deploy_checklist.md)
- [Supabase](../supabase/README.md), [migrações](../supabase/migrations/) e [migrações pendentes de revisão](../supabase/migrations_pending_review/README.md)

## Arquitetura

- [Contrato CORE × EXT para a coluna do Kanban](architecture/contrato_kanban_core_ext.md)
- [EXT Núbia v2: contrato semântico de serviços](architecture/nubia_ext_v2_contract.md)
- [Pipeline de venda consultiva `retail_v1`](operations/retail_pipeline_v1.md), com o pré-filtro do catálogo
- [Design System e estrutura CSS](architecture/design_system_modern_css_uiverse.md)

## Workflows n8n

- [Fontes canônicas](../n8n/sources/) e [gerador dos workflows](../scripts/build_noria_workflows.cjs)
- [Exports e workflows publicados](../n8n/workflows/README.md)
- [Motor de salão](../n8n/sources/salon/README.md) e [código compartilhado](../n8n/sources/shared/README.md)
- [Processamento conversacional do CORE WhatsApp](operations/guias/whatsapp_conversation_core.md)

Antes de uma publicação autorizada, confira no n8n os IDs e as versões ativas e compare com os artefatos locais.

## Guias de operação

- [Configuração de um tenant](operations/guias/onboarding_tenant.md)
- [Conversas em tempo real e envio manual](operations/guias/realtime_conversations_manual_replies.md)
- [Disparos e agendamentos](operations/guias/broadcasts_and_appointments.md)
- [Follow-ups no WhatsApp](operations/guias/whatsapp_follow_up.md)
- [Central de notificações do operador](operations/guias/operator-notification-center.md)
- [Desfecho e remarcação no I&C Salon](operations/guias/salon_desfecho_e_remarcacao.md)
- [I&C Salon: infraestrutura e ativação](operations/ic_salon_infra.md)
- [Núbia v2: publicação controlada, piloto e reversão](operations/nubia_v2_cutover.md)
- [Regras do redator do salão: cada regra em um lugar só (04/12/2026)](operations/salon_alinhamento_regras_2026-12-04.md)
- [Monitoramento de respostas (04/12/2026)](operations/monitoramento_respostas_2026-12-04.md)

## Planos

| Data | Plano |
| --- | --- |
| 06/11 | [Coluna "Confirmar agendamento"](operations/plano_coluna_confirmacao_agendamento.md) |
| 07/11 | [Tirar a Núbia do CORE](operations/planos/plano_nubia_fora_do_core.md) |
| 07/11 | [Símbolo, cor e papel das colunas vêm do Supabase](operations/planos/plano_simbolos_colunas_kanban.md) |
| 12/11 | [Ação sobre a auditoria das IAs](operations/planos/plano_acao_correcoes_ias_2026-11-12.md) |
| 12/11 | [Proteção do número nos disparos](operations/planos/plano_protecao_disparos_2026-11-12.md) |
| 21/11 | [Melhorias do painel, back e banco](operations/planos/plano_melhorias_painel_2026-11-21.md) |
| 28/11 | [Simulação de mensagens por tenant com o Gemini real](operations/plano_simulador_por_tenant.md) |
| 03/12 | [Entregas de 04 e 05/12](operations/plano_acao_entregas_04_e_05_12_2026-12-03.md) |
| 03/12 | [Correções dos outros tenants](operations/planos/plano_correcoes_outros_tenants_2026-12-03.md) |
| 05/12 | [Mensagens automáticas de agendamento](operations/plano_mensagens_agendamento_2026-12-05.md) |
| 06/12 | [Arte Bronze: fim da Black e frases fixas pelo Gemini](operations/planos/plano_fim_black_e_frases_fixas_arte_bronze_2026-12-06.md) |
| 06/12 | [Guarda de preço com nome abreviado e mensagens em lote](operations/planos/plano_guarda_preco_e_mensagens_em_lote_2026-12-06.md) |
| 07/12 | [Pendências para as equipes](operations/pendencias_equipes_2026-12-07.md) |
| 07/12 | [O que o registro deixa de fora e o registro com dia trocado](operations/planos/plano_pergunta_do_registro_2026-12-07.md) |
| 07/12 | [Segunda pessoa no mesmo pedido e auditor de preço](operations/planos/plano_segunda_pessoa_e_auditor_2026-12-07.md) |
| 24/12 | [Banco, código e testes: diagnóstico e plano](operations/planos/plano_banco_codigo_testes_2026-12-24.md) |
| 25/12 | [Limpeza de duplicações e respostas da IA](operations/planos/plano_limpeza_duplicacoes_2026-12-25.md) |
| 25/12 | [Cache dos prompts no Gemini: estudo](operations/planos/plano_cache_gemini_2026-12-25.md) |

## Auditorias e análises

| Data | Documento |
| --- | --- |
| 12/11 | [Funcionamento das IAs](operations/auditorias/auditoria_funcionamento_ias_2026-11-12.md) |
| 12/11 | [Kanban e agendamentos](operations/auditorias/auditoria_kanban_agendamentos_2026-11-12.md) |
| 21/11 | [Arquitetura e qualidade de código](operations/auditorias/auditoria_arquitetura_2026-11-21.md) |
| 21/11 | [Investigação de bugs e inconsistências](operations/auditorias/bugs_investigacao_2026-11-21.md) |
| 21/11 | [Revisão a três dos workflows retail](operations/auditorias/revisao_workflows_retail_2026-11-21.md) |
| 26/11 | [Conversas da semana e correções](operations/auditorias/analise_conversas_2026-11-26.md) |
| 28/11 | [Checagem da IA e da EXT da Núbia](operations/auditorias/checagem_ia_nubia_2026-11-28.md) |
| 08/12 | [Duplicação entre o CORE e o motor de salão](operations/auditorias/duplicacao_core_salon_2026-12-08.md) |

## Incidentes e correções

| Data | Documento |
| --- | --- |
| 09/11 | [Incidente I&C Salon](operations/correcoes/incidente_ic_salon_2026-11-09.md) |
| 10/11 | [NB Bronze: ausência de respostas e atraso de entrada](operations/correcoes/nb_bronze_entrada_atrasada_2026-11-10.md) |
| 12/11 | [Correções da auditoria das IAs](operations/correcoes/correcoes_ias_2026-11-12.md) |
| 12/11 | [Correções do Salon e da NB Bronze](operations/correcoes/correcoes_salon_nubia_2026-11-12.md) |
| 12/11 | [Salon: quem escreve × pessoa atendida](operations/correcoes/correcao_salon_interlocutor_destinatario_2026-11-12.md) |
| 12/11 | [Salon: preço sem pedido](operations/correcoes/correcao_salon_preco_nao_solicitado_2026-11-12.md) |
| 12/11 | [Modais de agendamento e proposta de horário](operations/correcoes/modais_agendamento_e_proposta_salon_2026-11-12.md) |
| 19/11 | [Fotos de perfil do WhatsApp: worker multi-tenant](operations/correcoes/fotos_perfil_worker_2026-11-19.md) |
| 19/11 | [Painel: carga de dados e recargas](operations/correcoes/painel_carga_dados_2026-11-19.md) |
| 19/11 | [I&C Salon: cartões que voltavam a Agendamentos](operations/correcoes/investigacao_kanban_salon_2026-11-19.md) |
| 19/11 | [NB Bronze (EXT v2): auditoria da resposta e conversas travadas](operations/correcoes/nubia_v2_auditoria_e_fila_2026-11-19.md) |
| 21/11 | [Bugs P1](operations/correcoes/correcao_bugs_p1_2026-11-21.md), [P2 do painel](operations/correcoes/correcao_bugs_p2_painel_2026-11-21.md), [P3](operations/correcoes/correcao_bugs_p3_2026-11-21.md) e [P4A do painel](operations/correcoes/correcao_bugs_p4a_painel_2026-11-21.md) |
| 21/11 | [Turno travado depois de um encaminhamento da IA](operations/correcoes/correcao_origem_controle_handoff_2026-11-21.md) |
| 21/11 | Refatoração: [Fase 1, proteções](operations/correcoes/refatoracao_fase1_guardrails_2026-11-21.md), [Fase 2, isolamento e proposta SQL](operations/correcoes/fase2_isolamento_relatorio_2026-11-21.md), [Fase 3, fronteira CORE × EXT](operations/correcoes/refatoracao_fase3_2026-11-21.md) e [Fase 4, poda do salão](operations/correcoes/refatoracao_fase4_salon_2026-11-21.md) |
| 27/11 | [C1: isolamento dos canais de WhatsApp](operations/correcoes/c1_isolamento_canais_2026-11-27.md) |
| 01/12 | [I&C Salon: simulação com o Gemini real](operations/correcoes/salon_simulacao_gemini_2026-12-01.md) |
| 03/12 | [I&C Salon: revisor, agendamentos e varredura dos tenants](operations/correcoes/ic_salon_revisor_agenda_e_varredura_2026-12-03.md) |
| 04/12 | [Roteador: comandos do painel e card de horário](operations/correcoes/roteador_comandos_painel_2026-12-04.md) |
| 16/12 | [JOYERÍA: indignação, pedido genérico e promessas falsas](operations/correcoes/joyeria_atendimento_2026-12-16.md) |
| 18/12 | [Custo do Gemini por tenant](operations/custo_gemini_por_tenant_2026-12-18.md) |
| 24/12 | [Regra em um lugar só: workflows × prompts, com a publicação pendente](operations/correcoes/regra_em_um_lugar_2026-12-24.md) |

## Histórico

Registros encerrados. Servem como evidência; o estado atual está nos guias, no retrato da estrutura e no n8n.

- [Julho a setembro de 2026](archive/2026-07_a_09/): arquitetura e plano de produto iniciais, hospedagem, interface e catálogo da JIW, guias antigos de cadastro de cliente (Telegram, migração 015), áudio e mídia no WhatsApp, encerramento de atendimento, registros da Núbia de setembro.
- [Outubro de 2026](archive/2026-10/): incidente do contrato da Gênesis, [estado de produção de 21/10](archive/2026-10/estado_producao_core_2026-10-21.md), [fila de turnos](archive/2026-10/turn_queue_lifecycle_review.md), cobertura semântica e tráfego pago, ciclo de correções de 27/10, runbook do contrato v2 da Gênesis, migração para um único CORE pai e plano do questionário da NB Bronze. O [plano de correção de 27/10](operations/plano_correcao_conversas_2026-10-27.md) fica em `operations/` porque um teste o cita.
- [Novembro de 2026](archive/2026-11/): retratos substituídos pela estrutura atual (estado do projeto e passagem de contexto de 11/11).
- [CORE × EXT de outubro de 2026](archive/core-ext-2026-10-18/) e [relatórios de outubro](archive/reports/).
