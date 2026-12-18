-- ARTE BRONZE: desfaz 23_revisor_flash_lite.sql (o revisor volta ao gemini-3.6-flash).

begin;

update public.tenant_settings
set settings = settings || jsonb_build_object('review_model', 'gemini-3.6-flash')
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  and settings->>'review_model' = 'gemini-3.5-flash-lite';

commit;
