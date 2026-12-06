import assert from 'node:assert/strict';
import {
  bandDiff,
  deriveColumns,
  iou,
  isChallenge,
  matchBlocks,
  rgbToHex,
} from './layout.mjs';

function runAssertions() {
  assert.equal(rgbToHex('rgb(24, 26, 32)'), '#181A20');
  assert.equal(rgbToHex('rgba(252, 213, 53, 1)'), '#FCD535');
  assert.equal(rgbToHex('#2ebd85'), '#2EBD85');

  assert.equal(isChallenge('Please verify you are human to continue'), true);
  assert.equal(isChallenge('安全验证 - Cloudflare'), true);
  assert.equal(isChallenge('BTCUSDT 永续合约'), false);

  const b1 = { x: 0, y: 0, w: 0.5, h: 0.5, role: 'panel' };
  const b2 = { x: 0, y: 0, w: 0.5, h: 0.5, role: 'panel' };
  assert.equal(iou(b1, b2), 1);

  const identical = matchBlocks([
    { x: 0, y: 0, w: 1, h: 0.07, role: 'topbar' },
    { x: 0, y: 0.1, w: 0.65, h: 0.85, role: 'panel' },
    { x: 0.65, y: 0.1, w: 0.35, h: 0.85, role: 'panel' },
  ], [
    { x: 0, y: 0, w: 1, h: 0.07, role: 'topbar' },
    { x: 0, y: 0.1, w: 0.65, h: 0.85, role: 'panel' },
    { x: 0.65, y: 0.1, w: 0.35, h: 0.85, role: 'panel' },
  ]);
  assert.equal(identical.layoutScore, 100);
  assert.equal(identical.missingInOurs.length, 0);
  assert.equal(identical.extraInOurs.length, 0);

  const officialThreeCols = [
    { x: 0, y: 0.1, w: 0.58, h: 0.85, role: 'panel' },
    { x: 0.58, y: 0.1, w: 0.2, h: 0.85, role: 'panel' },
    { x: 0.78, y: 0.1, w: 0.22, h: 0.85, role: 'panel' },
  ];
  const oursTwoCols = [
    { x: 0, y: 0.1, w: 0.65, h: 0.85, role: 'panel' },
    { x: 0.65, y: 0.1, w: 0.35, h: 0.85, role: 'panel' },
  ];
  const offCols = deriveColumns(officialThreeCols, { top: 0.1, bottom: 0.95 }, 1440);
  const ourCols = deriveColumns(oursTwoCols, { top: 0.1, bottom: 0.95 }, 1440);
  assert.equal(offCols.length, 3);
  assert.equal(ourCols.length, 2);

  const cmp = matchBlocks(officialThreeCols, oursTwoCols);
  assert.ok(cmp.missingInOurs.length >= 1);
  assert.ok(cmp.layoutScore < 100);

  const bands = bandDiff(
    [{ name: 'topbar', heightPx: 64 }, { name: 'bottombar', heightPx: 24 }],
    [{ name: 'topbar', heightPx: 34 }, { name: 'bottombar', heightPx: 24 }],
  );
  assert.equal(bands[0].mismatch, true);
  assert.equal(bands[0].deltaPx, -30);
  assert.equal(bands[1].mismatch, false);
}

if (typeof globalThis.test === 'function') {
  globalThis.test('ui-parity layout helpers score identical layouts, missing columns, and band height diffs', runAssertions);
} else {
  runAssertions();
  console.log('layout.test.mjs: all assertions passed');
}
