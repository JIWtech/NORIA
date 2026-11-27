// Regressão dos contratos afetados pela publicação CORE/EXT, sem Gemini pago ou envio WhatsApp.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const names = ['turn_transient_failures', 'genesis_service_authority', 'catalog_presentation_policy',
  'genesis_dialogue_recovery', 'sales_follow_up', 'genesis_sale_year_semantics', 'genesis_purchase_brand_authority',
  'genesis_commercial_policy_contract', 'genesis_deposit_ext_core', 'noria_build_idempotency', 'service_price_evidence',
  'telegram_error_privacy', 'genesis_identity_cache', 'human_services_handoff', 'handoff_three_scenarios',
  'noria_extension_semantics', 'noria_engine_subworkflow', 'noria_tenant_extension', 'noria_nubia_route',
  'nubia_extension_v2', 'noria_services_pipeline', 'booking_authorization', 'noria_primary_dialogue',
  'core_commercial_boundary', 'primary_response_boundary', 'core_unavailable_media', 'noria_document_identity',
  'sales_followup_database_policy', 'core_ext_contract_guards', 'semantic_courtesy', 'ad_vehicle_and_repeated_question', 'audio_batch_limit', 'media_notice', 'ad_inventory_candidates', 'observability_diagnostics', 'genesis_sale_mileage', 'follow_up_closure', 'ingress_landline_commercial', 'technical_hold_handoff', 'pending_conversation_fixes', 'semantic_contact_ignore_rpc', 'post_release_incidents', 'select_core_burst', 'ad_referral_multiline', 'ad_vehicle_presumed', 'stale_message_guard', 'ingress_rejection_log', 'appointment_request_core', 'appointment_request_commands', 'manual_reply_sender'];
const additional = ['scripts/test_business_hours_p3.cjs', 'scripts/test_claim_pin_interruption.cjs',
  'scripts/test_engine_assignment_origin.cjs', 'scripts/test_turn_control_engine_origin.cjs',
  'scripts/test_noria_retail.cjs', 'scripts/test_retail_pipeline_core.cjs', 'scripts/test_pipeline_contact_guard.cjs', 'scripts/test_admin_close_stale_turn_reviews.cjs',
  'scripts/test_retail_routing.cjs', 'scripts/test_retail_region.cjs', 'scripts/test_joyeria_extension.cjs',
  'scripts/audit_anti_hardcode.cjs', 'scripts/test_audit_anti_hardcode.cjs',
  'scripts/test_build_noria_workflows.cjs', 'scripts/test_noria_handoff_announcement.cjs',
  'scripts/test_noria_photo_promise.cjs',
  'scripts/test_shared_tenant_identity.cjs', 'scripts/test_shared_text_jid.cjs',
  'scripts/test_generic_approved_service_contract.cjs', 'scripts/test_nubia_previous_service.cjs',
  'scripts/test_salon_reschedule_invite.cjs', 'scripts/test_human_request_tenant_names.cjs',
  'scripts/test_whatsapp_normalize_entry.cjs', 'scripts/test_channel_instance_isolation_database.cjs',
  'clients/ic_saloon/conversation_adapter.test.cjs', 'clients/ic_saloon/conversation_route.test.cjs',
  'clients/ic_saloon/price_relay.test.cjs', 'clients/ic_saloon/price_relay_queue.test.cjs'];
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=3', ...names.map(name => 'scripts/test_' + name + '.cjs'), ...additional], {
  cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 60000, maxBuffer: 4e6,
  env: { ...process.env, MAGIA_TEST_MODULES: process.env.MAGIA_TEST_MODULES || path.resolve(__dirname, '../app/node_modules') },
});
const output = (result.stdout || '') + (result.stderr || '');
console.log(output.split('\n').filter(line => /^(?:ℹ |# )(?:tests|pass|fail|skipped|duration_ms)|^✖ /.test(line)).join('\n'));
if (result.error) console.error(result.error.code || 'RELEASE_TEST_ERROR');
process.exitCode = result.status === 0 && !result.error ? 0 : 1;
