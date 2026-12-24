'use strict';

/**
 * PRIVATE MEDIA — YOUTUBE-STYLE AUTOPLAY TESTS
 *
 * Verifies that:
 *   1. SET_AUTOPLAY toggles autoplayEnabled even when no video is playing.
 *   2. Manual queue and active playlist always take priority over autoplay.
 *   3. When queue & playlist are empty and autoplay is ON, autoAdvance and NEXT
 *      play a YouTube-suggested video WITHOUT adding anything to queue/playlist.
 *   4. GET /api/private-media/youtube/related respects auth and excludes
 *      current/queued/history videos.
 *   5. When autoplay is OFF, finishing the last track returns IDLE as before.
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const { User, PrivateMediaSession: Session } = require('../src/models');
const access = require('../src/services/privateMedia/access.service');
const sessionService = require('../src/services/privateMedia/session.service');
const youtubeService = require('../src/services/privateMedia/youtube.service');

let owner;
let outsider;
const origHasApiKey = youtubeService.hasApiKey;
const origGetRelated = youtubeService.getRelatedVideos;

const token = (u) => jwt.sign({ sub: u.id, tokenVersion: u.tokenVersion || 0 }, env.jwtSecret);
const cmd = (action, payload = {}, user = owner, room = 'private') => sessionService.issueCommand({
  commandId: crypto.randomUUID(), action, payload, actorUserId: user.id, room,
});
const makeVid = (ch, title) => ({
  videoId: ch.repeat(11),
  title,
  channelTitle: `Channel ${ch.toUpperCase()}`,
  durationSeconds: 180,
});

before(async () => {
  owner = await User.create({ name: 'Autoplay Owner', email: 'tienddph50842@gmail.com', passwordHash: 'x', role: 'user' });
  outsider = await User.create({ name: 'Autoplay Outsider', email: 'autoplay-out@test.local', passwordHash: 'x', role: 'user' });
  await access.resolveOwnerUserId({ force: true });
});

beforeEach(() => {
  youtubeService.hasApiKey = () => true;
  youtubeService.getRelatedVideos = async ({ excludeIds = [] }) => {
    const candidates = [
      { ...makeVid('x', 'Suggested Track X'), source: 'related' },
      { ...makeVid('y', 'Suggested Track Y'), source: 'related' },
      { ...makeVid('z', 'Suggested Track Z'), source: 'related' },
    ];
    return {
      videoId: 'aaaaaaaaaaa',
      items: candidates.filter((item) => !excludeIds.includes(item.videoId)),
      available: true,
      reason: null,
    };
  };
});

after(() => {
  youtubeService.hasApiKey = origHasApiKey;
  youtubeService.getRelatedVideos = origGetRelated;
});

test('normalizeTitleForDedup and buildRelatedQuery produce clean dedup keys and queries', () => {
  assert.equal(
    youtubeService.normalizeTitleForDedup('Sơn Tùng M-TP - Lạc Trôi (Official Music Video)'),
    youtubeService.normalizeTitleForDedup('Sơn Tùng M-TP - Lạc Trôi [Lyrics Video]'),
  );
  const query = youtubeService.buildRelatedQuery({
    title: 'Đen - Mang Tiền Về Cho Mẹ ft. Nguyên Thảo (M/V)',
    channelTitle: 'Đen Vâu Official',
    categoryId: '10',
    tags: ['Đen Vâu', 'Rap Việt'],
  });
  assert.ok(query.length > 0 && query.includes('Đen'));
});

test('SET_AUTOPLAY works even before a video is loaded and serializes autoplayEnabled', async () => {
  const on = await cmd('SET_AUTOPLAY', { enabled: true });
  assert.equal(on.state.autoplayEnabled, true);

  const off = await cmd('SET_AUTOPLAY', { enabled: false });
  assert.equal(off.state.autoplayEnabled, false);
});

test('autoAdvance stays IDLE when autoplay is OFF and queue is empty', async () => {
  await cmd('SET_AUTOPLAY', { enabled: false });
  const loaded = await cmd('LOAD_VIDEO', makeVid('a', 'Track A'));
  await Session.update({ referenceTime: new Date(Date.now() - 180 * 1000) }, { where: { id: loaded.state.sessionId } });

  const result = await sessionService.autoAdvance({
    userId: owner.id,
    room: 'private',
    currentQueueItemId: loaded.state.currentQueueItemId,
  });
  assert.equal(result.advanced, false);
  assert.equal(result.state.status, 'IDLE');
  assert.equal(result.state.video, null);
});

test('autoAdvance plays a suggested video when autoplay is ON without polluting queue', async () => {
  await cmd('SET_AUTOPLAY', { enabled: true });
  const loaded = await cmd('LOAD_VIDEO', makeVid('a', 'Track A'));
  await Session.update({ referenceTime: new Date(Date.now() - 180 * 1000) }, { where: { id: loaded.state.sessionId } });

  const result = await sessionService.autoAdvance({
    userId: owner.id,
    room: 'private',
    currentQueueItemId: loaded.state.currentQueueItemId,
  });
  assert.equal(result.advanced, true);
  assert.equal(result.state.status, 'PLAYING');
  assert.equal(result.state.video.videoId, 'xxxxxxxxxxx');
  assert.deepEqual(result.state.queue, []);
  assert.equal(result.state.playlist, null);

  // Advancing again skips both A (now in history) and X (current) → picks Y.
  await Session.update({ referenceTime: new Date(Date.now() - 180 * 1000) }, { where: { id: result.state.sessionId } });
  const second = await sessionService.autoAdvance({
    userId: owner.id,
    room: 'private',
    currentQueueItemId: result.state.currentQueueItemId,
  });
  assert.equal(second.advanced, true);
  assert.equal(second.state.video.videoId, 'yyyyyyyyyyy');
  assert.deepEqual(second.state.queue, []);
});

test('manual queue wins over YouTube-style autoplay', async () => {
  await cmd('SET_AUTOPLAY', { enabled: true });
  const loaded = await cmd('LOAD_VIDEO', makeVid('a', 'Track A'));
  await cmd('QUEUE_ADD', makeVid('q', 'Queued Track'));
  await Session.update({ referenceTime: new Date(Date.now() - 180 * 1000) }, { where: { id: loaded.state.sessionId } });

  const result = await sessionService.autoAdvance({
    userId: owner.id,
    room: 'private',
    currentQueueItemId: loaded.state.currentQueueItemId,
  });
  assert.equal(result.advanced, true);
  assert.equal(result.state.video.videoId, 'qqqqqqqqqqq');
});

test('NEXT jumps to a suggested video when autoplay is ON and queue is empty', async () => {
  await cmd('SET_AUTOPLAY', { enabled: true });
  await cmd('LOAD_VIDEO', makeVid('a', 'Track A'));
  const next = await cmd('NEXT');
  assert.equal(next.state.status, 'PLAYING');
  assert.equal(next.state.video.videoId, 'xxxxxxxxxxx');
  assert.deepEqual(next.state.queue, []);
});

test('GET /api/private-media/youtube/related conceals from outsiders and excludes current/queued/history', async () => {
  const denied = await request(app)
    .get('/api/private-media/youtube/related')
    .set('Authorization', `Bearer ${token(outsider)}`);
  assert.equal(denied.status, 404);

  let receivedExclude = [];
  youtubeService.getRelatedVideos = async ({ excludeIds = [] }) => {
    receivedExclude = excludeIds;
    return { videoId: 'aaaaaaaaaaa', items: [makeVid('y', 'Y')], available: true, reason: null };
  };

  await cmd('LOAD_VIDEO', makeVid('a', 'Track A'));
  await cmd('QUEUE_ADD', makeVid('x', 'Queued X'));

  const ok = await request(app)
    .get('/api/private-media/youtube/related')
    .set('Authorization', `Bearer ${token(owner)}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.available, true);
  assert.ok(receivedExclude.includes('aaaaaaaaaaa'));
  assert.ok(receivedExclude.includes('xxxxxxxxxxx'));
});
