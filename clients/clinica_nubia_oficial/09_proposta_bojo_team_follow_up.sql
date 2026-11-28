-- PROPOSTA (não aplicada). Exige autorização explícita do responsável antes de rodar em produção.
-- Núbia (NB Bronze): o bloco aprovado "bronze_jato_bojo" diz que a equipe explica os detalhes e organiza o agendamento,
-- mas apresentar o bloco não encaminhava a conversa. Caso real de 27/11 (20:34, Brasília): "esse jato no bojo é como?".
-- Com team_follow_up = true, a EXT (n8n/sources/nubia_extension.js) passa a encaminhar para a equipe sempre que autoriza esse
-- bloco (motivo APPROVED_BLOCK_TEAM_FOLLOW_UP). Depende da EXT nova publicada; com a EXT antiga a chave é ignorada.
-- Rollback: 09_proposta_bojo_team_follow_up_rollback.sql

begin;

update tenant_settings ts
set settings = jsonb_set(ts.settings, '{approved_messages,blocks,bronze_jato_bojo,team_follow_up}', 'true'::jsonb, true)
from tenants t
where t.id = ts.tenant_id
  and t.slug = 'clinica_nubia_oficial'
  and t.id = '563a93cd-a5c1-4412-a65f-be2e2d41bb88'
  and ts.settings #> '{approved_messages,blocks,bronze_jato_bojo}' is not null;

-- Conferência: deve devolver exatamente uma linha com true.
select ts.settings #> '{approved_messages,blocks,bronze_jato_bojo,team_follow_up}' as team_follow_up
from tenant_settings ts join tenants t on t.id = ts.tenant_id
where t.slug = 'clinica_nubia_oficial';

commit;
