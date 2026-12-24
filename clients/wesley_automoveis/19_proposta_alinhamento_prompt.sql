-- PROPOSTA, NÃO APLICADA. Gênesis (wesley_automoveis): prompt v14.26, cada regra em um lugar só.
-- Rollback: 19_proposta_alinhamento_prompt_rollback.sql.
--
-- Motivo:
-- 1. O prompt mandava preencher customer_vehicle.brand, campo que não existe no schema: a marca vai em sell_vehicle.brand.
-- 2. O prompt mandava "confirmar o dia" da visita, mas os dias de funcionamento já estão confirmados na configuração.
-- 3. Saem do prompt as regras que a EXT já envia ao modelo (critério e máximo da lista, campo year_unknown) e as que o
--    próprio prompt repetia (marca do veículo oferecido, entrada como requisito).
-- Aplicar junto com a publicação da EXT que tirou das instruções o que ficou só no prompt.
-- Proteção: só altera a Gênesis e só se o prompt no ar for exatamente o conferido em 24/12/2026.
begin;

do $$
declare
  t constant uuid := '74b57037-9349-4a9e-889c-b65fb63c983a';
  current_prompt text;
  current_revision text;
  new_prompt text;
  pair text[];
  pairs constant text[] := array[
    [$noria$SISTEMA COMERCIAL NORIA — GÊNESIS AUTOMÓVEIS — v14.25$noria$,
     $noria$SISTEMA COMERCIAL NORIA — GÊNESIS AUTOMÓVEIS — v14.26$noria$],
    [$noria$se a mensagem atual declarar que o cliente desconhece o ano, preencha semantic_intent.customer_vehicle.year_unknown=true e year_evidence_ids com os IDs inbound atuais. Ausência de ano ou incerteza sobre visita, preço ou outro assunto não comprova isso. A EXT aplica o encaminhamento previsto, sem insistir nem estimar o ano.$noria$,
     $noria$se o cliente disser que não sabe o ano, não insista nem estime.$noria$],
    [$noria$informe o endereço e o horário oficiais e oriente a confirmar o dia, sem inventar dias de abertura.$noria$,
     $noria$informe o endereço, os dias e o horário oficiais.$noria$],
    [$noria$Preencha customer_vehicle.brand com a marca canônica$noria$,
     $noria$Preencha sell_vehicle.brand com a marca canônica$noria$],
    [$noria$Se pedir opções, respeite official_facts.sales_policy.catalog_presentation: quando list_requires_criteria=true, peça um critério antes de listar; com critério, apresente no máximo max_items opções autorizadas. Quando a política permitir a lista, use action=catalog$noria$,
     $noria$Se pedir opções e a política permitir a lista, use action=catalog$noria$],
    [$noria$ Registre sua marca no campo estruturado correspondente somente quando o significado e a evidência a identificarem; Mencionar outra marca no contexto não troca a marca desse veículo. Normalize a marca semanticamente; não invente uma marca recusada por aproximação lexical.$noria$,
     ''],
    [$noria$ Entrada em dinheiro só é requisito quando deposit_required_for_progress=true; temperatura comercial não impede encaminhamento com coleta completa.$noria$,
     '']
  ];
begin
  if not exists (select 1 from public.tenants where id = t and slug = 'wesley_automoveis') then
    raise exception 'TENANT_NOT_FOUND';
  end if;
  select settings->>'system_prompt', settings->>'prompt_revision' into current_prompt, current_revision
  from public.tenant_settings where tenant_id = t for update;
  if md5(current_prompt) is distinct from 'f82a431cc4a4e40fd1b90702b24bed8f'
    or current_revision is distinct from 'wesley-sales-v14.25-contract-alignment-2026-10-23' then
    raise exception 'PROMPT_MUDOU';
  end if;

  new_prompt := current_prompt;
  foreach pair slice 1 in array pairs loop
    if position(pair[1] in new_prompt) = 0 then raise exception 'TRECHO_NAO_ENCONTRADO: %', left(pair[1], 60); end if;
    new_prompt := replace(new_prompt, pair[1], pair[2]);
  end loop;

  update public.tenant_settings
  set settings = settings || jsonb_build_object(
      'prompt_snapshot_before_v14_26', jsonb_build_object('revision', current_revision, 'system_prompt', current_prompt,
        'applied_md5', md5(new_prompt)),
      'system_prompt', new_prompt,
      'prompt_revision', 'wesley-sales-v14.26-single-source'),
    updated_at = now()
  where tenant_id = t;
end $$;

commit;
