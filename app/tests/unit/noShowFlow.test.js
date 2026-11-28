import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_SHOW_FLOWS, noShowFlow } from '../../src/services/appointments/noShowMessage.js';

// Fluxo da falta registrada (settings.appointment_outcome.no_show_flow): convite para remarcar (I&C Salon) ou
// mensagem com Pix. Substitui a escolha pelo slug; sem a opção, vale a mensagem com Pix.

const settings = (outcome, tracking = true) => ({ settings: { appointment_outcome_tracking: tracking, appointment_outcome: outcome } });

test('lê o fluxo configurado', () => {
  assert.equal(noShowFlow(settings({ no_show_flow: 'reschedule_invite' })), 'reschedule_invite');
  assert.equal(noShowFlow(settings({ no_show_flow: 'pix_message' })), 'pix_message');
});

test('sem a opção, ou com valor desconhecido, vale a mensagem com Pix', () => {
  assert.equal(noShowFlow(settings({})), 'pix_message');
  assert.equal(noShowFlow(settings({ no_show_flow: 'outro' })), 'pix_message');
  assert.equal(noShowFlow(settings(undefined)), 'pix_message');
});

test('sem comparecimento ligado não há fluxo de falta', () => {
  assert.equal(noShowFlow(settings({ no_show_flow: 'reschedule_invite' }, false)), null);
  assert.equal(noShowFlow({ settings: {} }), null);
  assert.equal(noShowFlow(null), null);
});

test('a lista de fluxos é fechada', () => {
  assert.deepEqual([...NO_SHOW_FLOWS].sort(), ['pix_message', 'reschedule_invite']);
});
