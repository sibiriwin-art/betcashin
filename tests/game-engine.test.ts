import test from 'node:test';
import assert from 'node:assert/strict';
import { drawSecureTargetSlot, TRACK_ORDER } from '../server/game/engine.ts';

test('drawSecureTargetSlot returns a valid position on the 24-cell track', () => {
  for (let i = 0; i < 500; i += 1) {
    const slot = drawSecureTargetSlot(0.70);
    assert.ok(Number.isInteger(slot));
    assert.ok(slot >= 0 && slot < TRACK_ORDER.length);
  }
});

test('track contains exactly 24 positions', () => {
  assert.equal(TRACK_ORDER.length, 24);
});

import { existsSync } from 'node:fs';
import { SYMBOLS } from '../src/game/constants.ts';

test('the six fruit symbols have a matching visual asset', () => {
  const assetNames = ['fraise', 'citron', 'orange', 'pasteque', 'raisin', 'ananas'];
  assert.equal(SYMBOLS.length, 6);
  for (const asset of assetNames) {
    assert.ok(existsSync(new URL(`../public/fruits/${asset}.webp`, import.meta.url)), `missing ${asset} image`);
  }
});
