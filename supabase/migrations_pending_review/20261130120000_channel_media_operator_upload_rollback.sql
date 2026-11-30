-- Rollback de 20261130120000_channel_media_operator_upload.sql: o painel volta a não conseguir
-- subir anexos (o envio de anexo pelo painel falha no upload). Arquivos já enviados permanecem.
drop policy if exists "channel_media_outbound_insert_member" on storage.objects;
