'use strict';

const assert = require('assert');
const { _test } = require('../netlify/functions/postback');

// 1. Verify GaintWall official SHA256(user_id + offer_id + transaction_id + secret)
const secret = '939491b04912110998a298ebb0472c70';
const h1 = _test.buildExpectedHash('uid_123', 'offer_45', 'tx_999', secret);
assert.strictEqual(h1.length, 64, 'SHA-256 hex digest must be 64 chars');
assert.strictEqual(_test.timingSafeHexEqual(h1, h1.toUpperCase()), true, 'Hex comparison must be case-insensitive');
assert.strictEqual(_test.timingSafeHexEqual(h1, 'deadbeef'), false, 'Mismatch must fail');

// 2. Verify parameter parsing supports lowercase and camelCase aliases
const p1 = _test.parsePostbackParams({
  user_id: 'u1',
  offer_id: 'o2',
  offer_name: 'Install Game',
  payout: '1.50',
  reward: '82.5',
  transaction_id: 'tx_1',
  status: 'Approved',
  hash: h1,
});
assert.strictEqual(p1.userId, 'u1');
assert.strictEqual(p1.offerId, 'o2');
assert.strictEqual(p1.status, 'approved');
assert.strictEqual(p1.reward, 82.5);

const p2 = _test.parsePostbackParams({
  userId: 'u2',
  offerId: 'o3',
  transactionId: 'tx_2',
  reward: '-55',
  status: 'rejected',
  hash: 'abc',
});
assert.strictEqual(p2.userId, 'u2');
assert.strictEqual(p2.txId, 'tx_2');
assert.strictEqual(p2.reward, -55);
assert.strictEqual(p2.status, 'rejected');

console.log('POSTBACK_UNIT_TESTS_OK');
