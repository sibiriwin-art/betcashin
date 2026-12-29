import test from 'node:test';
import assert from 'node:assert/strict';
import { isRealMoneyReleaseEnabled } from '../server/config/releaseGate.ts';

test('argent réel reste fermé si le flag est absent', () => {
  assert.equal(isRealMoneyReleaseEnabled({ approvalId: 'APPROVAL-123' }), false);
});

test('argent réel reste fermé si le flag est false', () => {
  assert.equal(isRealMoneyReleaseEnabled({ realMoneyEnabled: 'false', approvalId: 'APPROVAL-123' }), false);
});

test('argent réel reste fermé si la référence approbation est absente ou trop courte', () => {
  assert.equal(isRealMoneyReleaseEnabled({ realMoneyEnabled: 'true' }), false);
  assert.equal(isRealMoneyReleaseEnabled({ realMoneyEnabled: 'true', approvalId: 'abc' }), false);
});

test('argent réel peut seulement être demandé avec true explicite et référence valide', () => {
  assert.equal(isRealMoneyReleaseEnabled({ realMoneyEnabled: 'true', approvalId: 'APPROVAL-123' }), true);
  assert.equal(isRealMoneyReleaseEnabled({ realMoneyEnabled: 'TRUE', approvalId: 'APPROVAL-123' }), true);
});
