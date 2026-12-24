'use strict';

/**
 * PRIVATE MEDIA — LISTENING STREAK & DURATION LEADERBOARD TESTS
 *
 * Verifies:
 *   1. Server-clock heartbeat tracking credits only PLAYING state and ignores
 *      long idle/sleep gaps.
 *   2. Daily streak increments across consecutive Vietnam calendar days, keeps
 *      longestStreak, and expires visually when a day is missed.
 *   3. Sub-threshold days (< 30s) credit duration but do not advance streak.
 *   4. GET /api/private-media/stats ranks longest listener first, supports
 *      scope=today and scope=all, and returns 404 to unauthorized callers.
 */

const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const { User, PrivateMediaListenDay: ListenDay, PrivateMediaListenStat: ListenStat } = require('../src/models');
const access = require('../src/services/privateMedia/access.service');
const stats = require('../src/services/privateMedia/listenStats.service');

let owner;
let alice;
let bob;
let outsider;

const token = (u) => jwt.sign({ sub: u.id, tokenVersion: u.tokenVersion || 0 }, env.jwtSecret);

before(async () => {
  owner = await User.create({ name: 'Owner', email: 'tienddph50842@gmail.com', passwordHash: 'x', role: 'user' });
  alice = await User.create({ name: 'Alice', email: 'stats-alice@test.local', passwordHash: 'x', role: 'user' });
  bob = await User.create({ name: 'Bob', email: 'stats-bob@test.local', passwordHash: 'x', role: 'user' });
  outsider = await User.create({ name: 'Outsider', email: 'stats-out@test.local', passwordHash: 'x', role: 'user' });
  await access.resolveOwnerUserId({ force: true });
  await access.grantAccess({ actorUserId: owner.id, targetUserId: alice.id, permissions: { view: true } });
  await access.grantAccess({ actorUserId: owner.id, targetUserId: bob.id, permissions: { view: true } });
});

beforeEach(async () => {
  stats.resetBuffers();
  await ListenDay.destroy({ where: {} });
  await ListenStat.destroy({ where: {} });
});

test('heartbeat credits only PLAYING state and ignores sleep/idle gaps', async () => {
  const t0 = new Date('2026-12-24T03:00:00Z').getTime(); // 10:00 VN
  // First pulse sets baseline (no credit yet).
  await stats.recordHeartbeat({ userId: owner.id, playerState: 1, now: t0 });
  // Normal 3s ticks while playing.
  await stats.recordHeartbeat({ userId: owner.id, playerState: 1, now: t0 + 3000 });
  await stats.recordHeartbeat({ userId: owner.id, playerState: 1, now: t0 + 6000 });
  // Paused pulse stops clock and flushes accumulated 6s.
  await stats.recordHeartbeat({ userId: owner.id, playerState: 2, now: t0 + 9000 });
  // Huge 2-hour gap while resuming must NOT credit 2 hours.
  await stats.recordHeartbeat({ userId: owner.id, playerState: 1, now: t0 + 2 * 3600 * 1000 });
  await stats.recordHeartbeat({ userId: owner.id, playerState: 1, now: t0 + 2 * 3600 * 1000 + 3000 });
  await stats.flushUser(owner.id, t0 + 2 * 3600 * 1000 + 3000);

  const row = await ListenStat.findByPk(owner.id);
  assert.equal(Number(row.totalSeconds), 9);
  assert.equal(Number(row.currentStreak), 0); // < 30s does not qualify streak yet
});

test('streak advances across consecutive days, tracks longest, and expires when missed', async () => {
  await stats.creditListeningSeconds({ userId: alice.id, day: '2026-12-20', seconds: 120 });
  await stats.creditListeningSeconds({ userId: alice.id, day: '2026-12-21', seconds: 60 });
  await stats.creditListeningSeconds({ userId: alice.id, day: '2026-12-22', seconds: 45 });
  // Missed 2026-12-23, resumed 2026-12-24 -> current resets to 1, longest stays 3.
  const resumed = await stats.creditListeningSeconds({ userId: alice.id, day: '2026-12-24', seconds: 30 });
  assert.equal(resumed.currentStreak, 1);
  assert.equal(resumed.longestStreak, 3);
  assert.equal(resumed.totalSeconds, 255);

  // Reading on 2026-12-26 (2 days later) shows effective streak = 0.
  const expired = await stats.getLeaderboard({
    userId: alice.id,
    scope: 'all',
    now: new Date('2026-12-26T05:00:00Z'),
  });
  assert.equal(expired.me.currentStreak, 0);
  assert.equal(expired.me.longestStreak, 3);
});

test('GET /api/private-media/stats ranks longest listener first and conceals from outsiders', async () => {
  const denied = await request(app)
    .get('/api/private-media/stats')
    .set('Authorization', `Bearer ${token(outsider)}`);
  assert.equal(denied.status, 404);

  const today = require('../src/services/privateMedia/chatTime').dayKey();
  await stats.creditListeningSeconds({ userId: alice.id, day: today, seconds: 600 });
  await stats.creditListeningSeconds({ userId: bob.id, day: '2026-12-20', seconds: 3600 });
  await stats.creditListeningSeconds({ userId: bob.id, day: today, seconds: 120 });

  // All-time: Bob (3720s) > Alice (600s)
  const allRes = await request(app)
    .get('/api/private-media/stats?scope=all')
    .set('Authorization', `Bearer ${token(alice)}`);
  assert.equal(allRes.status, 200);
  assert.equal(allRes.body.leaderboard[0].userId, bob.id);
  assert.equal(allRes.body.leaderboard[0].totalSeconds, 3720);
  assert.equal(allRes.body.leaderboard[1].userId, alice.id);
  assert.equal(allRes.body.me.rank, 2);

  // Today: Alice (600s) > Bob (120s)
  const todayRes = await request(app)
    .get('/api/private-media/stats?scope=today')
    .set('Authorization', `Bearer ${token(alice)}`);
  assert.equal(todayRes.status, 200);
  assert.equal(todayRes.body.leaderboard[0].userId, alice.id);
  assert.equal(todayRes.body.leaderboard[0].todaySeconds, 600);
  assert.equal(todayRes.body.leaderboard[1].userId, bob.id);
  assert.equal(todayRes.body.me.rank, 1);

  // 7-day recentDays calendar strip is returned for the caller.
  assert.equal(todayRes.body.me.recentDays.length, 7);
  assert.equal(todayRes.body.me.recentDays[6].isToday, true);
  assert.equal(todayRes.body.me.recentDays[6].qualified, true);
});

test('scope=streak ranks by active streak first, then longest streak', async () => {
  const today = require('../src/services/privateMedia/chatTime').dayKey();
  const prev1 = require('../src/services/privateMedia/chatTime').dayKey(
    new Date(require('../src/services/privateMedia/chatTime').dayStartsAt(today).getTime() - 1000),
  );
  // Alice has a 2-day active streak (prev1 + today) with modest total time.
  await stats.creditListeningSeconds({ userId: alice.id, day: prev1, seconds: 60 });
  await stats.creditListeningSeconds({ userId: alice.id, day: today, seconds: 60 });
  // Bob listened 2 hours today only (1-day streak).
  await stats.creditListeningSeconds({ userId: bob.id, day: today, seconds: 7200 });

  const streakRes = await request(app)
    .get('/api/private-media/stats?scope=streak')
    .set('Authorization', `Bearer ${token(alice)}`);
  assert.equal(streakRes.status, 200);
  assert.equal(streakRes.body.leaderboard[0].userId, alice.id);
  assert.equal(streakRes.body.leaderboard[0].currentStreak, 2);
  assert.equal(streakRes.body.leaderboard[1].userId, bob.id);
  assert.equal(streakRes.body.leaderboard[1].currentStreak, 1);
});
