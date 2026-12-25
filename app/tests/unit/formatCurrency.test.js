import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCurrency as formatCurrencyFromDataService } from '../../src/dataService.js';
import { formatBrl, formatCurrency } from '../../src/utils/formatCurrency.js';

test('formatCurrency: formats zero, integers, thousands, and negative amounts in BRL without cents', () => {
  // Uses non-breaking space (\u00a0) per pt-BR Intl standard
  assert.equal(formatCurrency(0), 'R$\u00a00');
  assert.equal(formatCurrency(100), 'R$\u00a0100');
  assert.equal(formatCurrency(1000), 'R$\u00a01.000');
  assert.equal(formatCurrency(250000), 'R$\u00a0250.000');
  assert.equal(formatCurrency(-500), '-R$\u00a0500');
});

test('formatCurrency: rounds fractional amounts according to maximumFractionDigits = 0', () => {
  assert.equal(formatCurrency(1234.56), 'R$\u00a01.235');
  assert.equal(formatCurrency(1234.4), 'R$\u00a01.234');
  assert.equal(formatCurrency(99.9), 'R$\u00a0100');
});

test('formatCurrency: handles falsy and invalid values safely by defaulting to R$ 0', () => {
  assert.equal(formatCurrency(null), 'R$\u00a00');
  assert.equal(formatCurrency(undefined), 'R$\u00a00');
  assert.equal(formatCurrency(''), 'R$\u00a00');
  assert.equal(formatCurrency(NaN), 'R$\u00a00');
  assert.equal(formatCurrency(false), 'R$\u00a00');
});

test('formatBrl: recebe centavos e mostra os centavos', () => {
  assert.equal(formatBrl(12345), 'R$\u00a0123,45');
  assert.equal(formatBrl(1500000), 'R$\u00a015.000,00');
});

test('dataService facade: entrega a mesma formatCurrency', () => {
  assert.equal(formatCurrencyFromDataService, formatCurrency);
});
