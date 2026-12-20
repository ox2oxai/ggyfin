import test from 'node:test';
import assert from 'node:assert/strict';
import { amountToIndianWords } from './validation.js';

test('amountToIndianWords converts INR amounts accurately', () => {
  assert.equal(amountToIndianWords(0), 'Zero Rupees Only');
  assert.equal(amountToIndianWords(-50), 'Zero Rupees Only');
  assert.equal(amountToIndianWords(1), 'One Rupee Only');
  assert.equal(amountToIndianWords(10000), 'Ten Thousand Rupees Only');
  assert.equal(amountToIndianWords(250000), 'Two Lakh Fifty Thousand Rupees Only');
  assert.equal(amountToIndianWords(1254321), 'Twelve Lakh Fifty Four Thousand Three Hundred Twenty One Rupees Only');
  assert.equal(amountToIndianWords(10000000), 'One Crore Rupees Only');
  assert.equal(amountToIndianWords(500.5), 'Five Hundred Rupees and Fifty Paise Only');
});
