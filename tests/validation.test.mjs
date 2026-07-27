import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuantity, parseRecognizedDate, validateBackup, validateProduct } from '../js/validation.js';

test('quantity is a positive whole-number amount', () => {
  assert.equal(parseQuantity('1'), 1);
  assert.equal(parseQuantity('4'), 4);
  assert.equal(parseQuantity('0'), null);
  assert.equal(parseQuantity('1.5'), null);
});

test('only name and quantity are required', () => {
  const result = validateProduct({ name: 'Naturjoghurt', quantity: 1 });
  assert.equal(result.valid, true);
  assert.equal(result.product.quantity, 1);
  assert.equal(result.product.brand, '');
});

test('German expiration text is recognized without translation', () => {
  const result = parseRecognizedDate('Mindestens haltbar bis 07.09.2026');
  assert.equal(result.dateKey, '2026-09-07');
});

test('invalid calendar dates are rejected by OCR parser', () => {
  assert.equal(parseRecognizedDate('MHD 31.02.2026'), null);
});

test('backup validation accepts a complete inventory payload', () => {
  const result = validateBackup({ products: [{ name: 'Milch', quantity: 2 }] });
  assert.equal(result.valid, true);
  assert.equal(result.products.length, 1);
});
