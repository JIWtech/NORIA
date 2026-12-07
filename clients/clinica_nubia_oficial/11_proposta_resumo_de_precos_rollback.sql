-- Rollback de 11_proposta_resumo_de_precos.sql: remove business_facts.price_overview da NB Bronze.
-- Sem a chave, pergunta de preço sem serviço definido volta a receber o menu completo (bloco catalogo).
begin;

update public.tenant_settings s
set settings = s.settings #- '{business_facts,price_overview}'
from public.tenants t
where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial'
  and s.settings->'business_facts' ? 'price_overview';

commit;
