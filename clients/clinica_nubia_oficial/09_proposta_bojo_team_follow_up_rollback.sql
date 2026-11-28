-- Rollback de 09_proposta_bojo_team_follow_up.sql: remove só a chave team_follow_up do bloco bronze_jato_bojo.
begin;

update tenant_settings ts
set settings = ts.settings #- '{approved_messages,blocks,bronze_jato_bojo,team_follow_up}'
from tenants t
where t.id = ts.tenant_id
  and t.slug = 'clinica_nubia_oficial'
  and t.id = '563a93cd-a5c1-4412-a65f-be2e2d41bb88';

select ts.settings #> '{approved_messages,blocks,bronze_jato_bojo}' ? 'team_follow_up' as ainda_tem_chave
from tenant_settings ts join tenants t on t.id = ts.tenant_id
where t.slug = 'clinica_nubia_oficial';

commit;
