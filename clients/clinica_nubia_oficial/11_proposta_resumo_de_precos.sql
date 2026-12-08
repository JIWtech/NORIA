-- APLICADA no NORIA-prod em 08/12/2026 00:12 UTC, com autorização do responsável (1 linha). Reaplicar não muda nada.
-- Rollback: 11_proposta_resumo_de_precos_rollback.sql.
--
-- Caso real de 07/12: "Qual é o preço do bronzeamento?" recebia o menu inteiro (bloco catalogo), com
-- banhos de lua, combos e adicionais. A cliente só perguntou o valor do bronzeamento.
-- A EXT Núbia v2 lê business_facts.price_overview.service_ids:
--   pergunta de preço sem serviço definido -> fatos de nome e preço desses serviços (PRICE_OVERVIEW),
--   resposta curta e oferta do menu completo (price_overview.full_catalog_available);
--   pedido explícito de menu/tabela (tópico catalog) -> continua enviando o bloco catalogo;
--   sem a chave, ou com um serviço inativo/sem preço (PRICE_OVERVIEW_INVALID) -> comportamento de hoje.
-- Depende da EXT e do CORE com PRICE_OVERVIEW publicados; antes disso a chave é ignorada.
-- A ordem da lista é a ordem da resposta.
-- Teste antes de aplicar (só em memória): node scripts/simulador/simular_tenant.cjs --tenant clinica_nubia_oficial
--   --configuracao clients/clinica_nubia_oficial/simulador/proposta_11_resumo_de_precos.json preco_generico_e_menu
-- O JSON repete esta mesma lista; mude os dois juntos.
begin;

update public.tenant_settings s
set settings = jsonb_set(s.settings, '{business_facts,price_overview}', jsonb_build_object(
  'service_ids', jsonb_build_array('bronze_classico', 'bronze_no_sol', 'bronze_premium', 'bronze_comfort', 'bronze_jato_corpo_todo')
), true)
from public.tenants t
where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial'
  and jsonb_typeof(s.settings->'business_facts') = 'object'
  and not (s.settings->'business_facts' ? 'price_overview');

commit;
