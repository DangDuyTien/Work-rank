'use strict';

/**
 * PRIVATE MEDIA — CHỢ CÔNG SỞ MARKET & 200Đ/MIN REWARD TESTS
 */

const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const {
  User,
  PrivateMediaWallet: Wallet,
  PrivateMediaHolding: Holding,
  PrivateMediaListenDay: ListenDay,
  PrivateMediaListenStat: ListenStat,
} = require('../src/models');
const access = require('../src/services/privateMedia/access.service');
const listenStats = require('../src/services/privateMedia/listenStats.service');
const market = require('../src/services/privateMedia/market.service');

let owner;
let alice;
let bob;
let outsider;

const token = (u) => jwt.sign({ sub: u.id, tokenVersion: u.tokenVersion || 0 }, env.jwtSecret);

before(async () => {
  owner = await User.create({ name: 'Market Owner', email: 'tienddph50842@gmail.com', passwordHash: 'x', role: 'user' });
  alice = await User.create({ name: 'Alice', email: 'mkt-alice@test.local', passwordHash: 'x', role: 'user' });
  bob = await User.create({ name: 'Bob', email: 'mkt-bob@test.local', passwordHash: 'x', role: 'user' });
  outsider = await User.create({ name: 'Outsider', email: 'mkt-out@test.local', passwordHash: 'x', role: 'user' });
  await access.resolveOwnerUserId({ force: true });
  await access.grantAccess({ actorUserId: owner.id, targetUserId: alice.id, permissions: { view: true } });
  await access.grantAccess({ actorUserId: owner.id, targetUserId: bob.id, permissions: { view: true } });
});

beforeEach(async () => {
  listenStats.resetBuffers();
  await Holding.destroy({ where: {} });
  await Wallet.destroy({ where: {} });
  await ListenDay.destroy({ where: {} });
  await ListenStat.destroy({ where: {} });
});

test('getMarketSnapshot is deterministic within a 2-minute bucket and stays within price bounds', () => {
  const t = new Date('2026-12-24T07:34:10Z').getTime();
  const s1 = market.getMarketSnapshot(t);
  const s2 = market.getMarketSnapshot(t + 30_000);
  assert.equal(s1.bucket, s2.bucket);
  assert.deepEqual(s1.items, s2.items);
  assert.equal(s1.items.length, 5);
  assert.ok(s1.headline?.text?.length > 10);
  for (const item of s1.items) {
    assert.equal(item.history.length, 12);
    assert.ok(item.price >= item.minPrice && item.price <= item.maxPrice);
  }
});

test('listening earns 200đ/min with remainder carry-over, streak multiplier, and shared room bonus', async () => {
  // 45s -> remainder 45s, 0đ yet.
  const r1 = await market.creditListeningReward({ userId: alice.id, seconds: 45, currentStreak: 1, room: 'private' });
  assert.equal(r1.earned, 0);
  assert.equal(r1.remainderSeconds, 45);

  // +30s -> 75s total => 1 full min (200đ) + 15s remainder.
  const r2 = await market.creditListeningReward({ userId: alice.id, seconds: 30, currentStreak: 1, room: 'private' });
  assert.equal(r2.earned, 200);
  assert.equal(r2.balance, 200);
  assert.equal(r2.remainderSeconds, 15);

  // 7-day streak (×1.5) in shared room (×1.25) => 200 * 1.5 * 1.25 = 375đ/min.
  const r3 = await market.creditListeningReward({ userId: alice.id, seconds: 60, currentStreak: 7, room: 'shared' });
  assert.equal(r3.earned, 375);
  assert.equal(r3.balance, 575);
});

test('creditListeningSeconds automatically credits the listener wallet', async () => {
  await listenStats.creditListeningSeconds({ userId: bob.id, day: '2026-12-24', seconds: 120, room: 'private' });
  const wallet = await Wallet.findByPk(bob.id);
  assert.equal(Number(wallet.balance), 400);
});

test('buy and sell enforce balance/holdings, compute weighted avgCost and netWorth leaderboard', async () => {
  const denied = await request(app)
    .get('/api/private-media/market')
    .set('Authorization', `Bearer ${token(outsider)}`);
  assert.equal(denied.status, 404);

  const deniedTrade = await request(app)
    .post('/api/private-media/market/trade')
    .set('Authorization', `Bearer ${token(outsider)}`)
    .send({ itemKey: 'candy', side: 'buy', quantity: 1 });
  assert.equal(deniedTrade.status, 404);

  // Give Alice 2000đ and Bob 500đ from listening.
  await market.creditListeningReward({ userId: alice.id, seconds: 600, currentStreak: 1, room: 'private' }); // 2000đ
  await market.creditListeningReward({ userId: bob.id, seconds: 150, currentStreak: 1, room: 'private' }); // 400đ

  // Alice buys 2 candies.
  const buy = await request(app)
    .post('/api/private-media/market/trade')
    .set('Authorization', `Bearer ${token(alice)}`)
    .send({ itemKey: 'candy', side: 'buy', quantity: 2 });
  assert.equal(buy.status, 200);
  assert.equal(buy.body.trade.side, 'buy');
  assert.equal(buy.body.trade.holdingQuantity, 2);
  assert.equal(buy.body.state.wallet.netWorth, 2000);

  // Buying more than balance is rejected cleanly.
  const tooMuch = await request(app)
    .post('/api/private-media/market/trade')
    .set('Authorization', `Bearer ${token(alice)}`)
    .send({ itemKey: 'cassette', side: 'buy', quantity: 10 });
  assert.equal(tooMuch.status, 400);
  assert.equal(tooMuch.body.code, 'INSUFFICIENT_BALANCE');

  // Selling more than held is rejected.
  const overSell = await request(app)
    .post('/api/private-media/market/trade')
    .set('Authorization', `Bearer ${token(alice)}`)
    .send({ itemKey: 'candy', side: 'sell', quantity: 5 });
  assert.equal(overSell.status, 400);
  assert.equal(overSell.body.code, 'INSUFFICIENT_HOLDINGS');

  // Sell 1 candy back.
  const sell = await request(app)
    .post('/api/private-media/market/trade')
    .set('Authorization', `Bearer ${token(alice)}`)
    .send({ itemKey: 'candy', side: 'sell', quantity: 1 });
  assert.equal(sell.status, 200);
  assert.equal(sell.body.trade.holdingQuantity, 1);
  assert.equal(sell.body.state.leaderboard[0].userId, alice.id);
  assert.equal(sell.body.state.leaderboard[1].userId, bob.id);

  // Bob sees Alice as rivalAbove with exact wealth gap + listening metadata.
  const bobView = await request(app)
    .get('/api/private-media/market')
    .set('Authorization', `Bearer ${token(bob)}`);
  assert.equal(bobView.status, 200);
  assert.equal(bobView.body.wallet.rank, 2);
  assert.equal(bobView.body.wallet.rivalAbove.userId, alice.id);
  assert.equal(bobView.body.wallet.rivalAbove.gap, 1600);
  assert.equal(typeof bobView.body.leaderboard[0].totalSeconds, 'number');
  assert.equal(typeof bobView.body.leaderboard[0].isListening, 'boolean');
});
