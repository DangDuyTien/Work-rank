'use strict';

/**
 * PRIVATE MEDIA — TAB CLOSE CHECKPOINT / RESUME TESTS
 *
 * Verifies:
 *   1. POST /api/private-media/session/checkpoint saves exact playhead and
 *      pauses playback so reopening later resumes at the exact second.
 *   2. Stale checkpoints (wrong itemId or old revision) are rejected.
 *   3. pauseOnLastPlayerLeave freezes playback at the last verified live
 *      heartbeat position instead of letting the clock run to the end.
 *   4. hasPrevious is accurately exposed for the transport Previous button.
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const { User, PrivateMediaSession: Session } = require('../src/models');
const access = require('../src/services/privateMedia/access.service');
const sessionService = require('../src/services/privateMedia/session.service');

let owner;
let outsider;

const token = (u) => jwt.sign({ sub: u.id, tokenVersion: u.tokenVersion || 0 }, env.jwtSecret);
const cmd = (action, payload = {}, room = 'private') => sessionService.issueCommand({
  commandId: crypto.randomUUID(), action, payload, actorUserId: owner.id, room,
});

before(async () => {
  owner = await User.create({ name: 'Resume Owner', email: 'tienddph50842@gmail.com', passwordHash: 'x', role: 'user' });
  outsider = await User.create({ name: 'Resume Outsider', email: 'resume-out@test.local', passwordHash: 'x', role: 'user' });
  await access.resolveOwnerUserId({ force: true });
});

test('checkpoint preserves exact playhead and pauses playback; stale ones are rejected', async () => {
  const denied = await request(app)
    .post('/api/private-media/session/checkpoint')
    .set('Authorization', `Bearer ${token(outsider)}`)
    .send({ currentQueueItemId: 'x', revision: 1, position: 100 });
  assert.equal(denied.status, 404);

  const loaded = await cmd('LOAD_VIDEO', { videoId: 'aaaaaaaaaaa', title: 'Long Episode', durationSeconds: 1800 });
  assert.equal(loaded.state.status, 'PLAYING');

  // Stale revision must be ignored.
  const stale = await request(app)
    .post('/api/private-media/session/checkpoint')
    .set('Authorization', `Bearer ${token(owner)}`)
    .send({
      currentQueueItemId: loaded.state.currentQueueItemId,
      revision: loaded.state.sessionRevision - 1,
      position: 42,
    });
  assert.equal(stale.status, 200);
  assert.equal(stale.body.saved, false);
  assert.equal(stale.body.reason, 'STALE_REVISION');

  // Fresh checkpoint saves exact second 742 (12:22) and pauses.
  const ok = await request(app)
    .post('/api/private-media/session/checkpoint')
    .set('Authorization', `Bearer ${token(owner)}`)
    .send({
      currentQueueItemId: loaded.state.currentQueueItemId,
      revision: loaded.state.sessionRevision,
      position: 742.6,
    });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.saved, true);
  assert.equal(ok.body.state.status, 'PAUSED');
  assert.ok(Math.abs(ok.body.state.currentTime - 742.6) < 0.2);

  // Even 3 hours later, reopening reads the exact same paused spot (742.6s).
  await Session.update(
    { referenceTime: new Date(Date.now() - 3 * 3600 * 1000) },
    { where: { id: loaded.state.sessionId } },
  );
  const reopened = await sessionService.getSessionState(owner.id, 'private');
  assert.equal(reopened.status, 'PAUSED');
  assert.ok(Math.abs(reopened.currentTime - 742.6) < 0.2);
});

test('pauseOnLastPlayerLeave freezes at last live heartbeat position when tab dies abruptly', async () => {
  const loaded = await cmd('LOAD_VIDEO', { videoId: 'bbbbbbbbbbb', title: 'Podcast', durationSeconds: 3600 });
  await sessionService.syncPlayerProgress({
    currentQueueItemId: loaded.state.currentQueueItemId,
    durationSeconds: 3600,
    position: 515,
    playerState: 1,
  }, owner.id, 'private');

  const paused = await sessionService.pauseOnLastPlayerLeave(owner.id, 'private');
  assert.equal(paused.status, 'PAUSED');
  assert.equal(paused.playerOnline, false);
  assert.ok(Math.abs(paused.currentTime - 515) < 1);
});

test('hasPrevious becomes true after advancing to a second track', async () => {
  const first = await cmd('LOAD_VIDEO', { videoId: 'ccccccccccc', title: 'First', durationSeconds: 200 });
  assert.equal(first.state.hasPrevious, false);

  await cmd('QUEUE_ADD', { videoId: 'ddddddddddd', title: 'Second', durationSeconds: 200 });
  const second = await cmd('NEXT');
  assert.equal(second.state.video.videoId, 'ddddddddddd');
  assert.equal(second.state.hasPrevious, true);
});
