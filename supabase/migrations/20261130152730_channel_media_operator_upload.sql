-- Envio de anexos pelo painel (manual_reply): o operador sobe o arquivo no bucket privado
-- channel-media e o roteador do n8n gera uma URL assinada para enviar pela Evolution.
--
-- Escopo da escrita: só membros ativos do tenant e só em <slug>/outbound/<arquivo>.
-- Comparação exata da primeira pasta com o slug, como a política de leitura publicada
-- (channel_media_read_member, escopo exato aplicado em 20261024025505).
-- Sem UPDATE/DELETE: o arquivo enviado é o registro do que o cliente recebeu.
-- Tamanho máximo continua no bucket (file_size_limit 10 MiB, migração 014).
-- Rollback: supabase/migrations_pending_review/20261130120000_channel_media_operator_upload_rollback.sql
drop policy if exists "channel_media_outbound_insert_member" on storage.objects;
create policy "channel_media_outbound_insert_member"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'channel-media'
  and array_length(storage.foldername(storage.objects.name), 1) = 2
  and (storage.foldername(storage.objects.name))[2] = 'outbound'
  and exists (
    select 1
    from public.tenant_members tm
    join public.tenants t on t.id = tm.tenant_id
    where tm.user_id = (select auth.uid())
      and tm.status = 'active'
      and (storage.foldername(storage.objects.name))[1] = t.slug
  )
);
