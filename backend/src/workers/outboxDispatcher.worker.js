'use strict';

/**
 * outboxDispatcher.worker.js
 *
 * Background worker that polls event_outbox for PENDING rows and dispatches
 * them into competition_events (the Event Store).
 *
 * Design:
 *   - Polling interval: configurable via OUTBOX_POLL_INTERVAL_MS (default 2000ms)
 *   - Batch size: configurable via OUTBOX_BATCH_SIZE (default 50)
 *   - On duplicate idempotency_key in Event Store → silently ACK (mark DISPATCHED)
 *   - On error → mark outbox row FAILED, log, continue (do NOT crash worker)
 *   - Graceful shutdown on SIGTERM / SIGINT
 *
 * Usage (from server.js):
 *   const outboxDispatcher = require('./workers/outboxDispatcher.worker');
 *   outboxDispatcher.start();
 */

const outboxService = require('../services/competition/outbox.service');
const eventStoreService = require('../services/competition/eventStore.service');

const POLL_INTERVAL_MS = Number(process.env.OUTBOX_POLL_INTERVAL_MS ?? 2000);
const MAX_IDLE_INTERVAL_MS = Number(process.env.OUTBOX_MAX_IDLE_INTERVAL_MS ?? 120000);
const BATCH_SIZE = Number(process.env.OUTBOX_BATCH_SIZE ?? 50);

let running = false;
let timerId = null;
let lastHeartbeatAt = null;
let activeBatchPromise = null;
let idleStreak = 0;

function getStatus() {
  return {
    running,
    lastHeartbeatAt,
    pollIntervalMs: POLL_INTERVAL_MS,
    batchSize: BATCH_SIZE,
  };
}

/**
 * Process one batch of pending outbox rows.
 */
async function processBatch() {
  lastHeartbeatAt = new Date();
  const rows = await outboxService.fetchPendingBatch(BATCH_SIZE);
  if (rows.length === 0) return 0;

  for (const row of rows) {
    try {
      const { isDuplicate } = await eventStoreService.ingestFromOutbox(row);

      if (isDuplicate) {
        // Event already in store — idempotent ACK, mark dispatched to stop retrying
        await outboxService.markDispatched(row.id);
        continue;
      }

      await outboxService.markDispatched(row.id);
    } catch (err) {
      // Non-fatal: log and mark failed; worker continues with next row
      console.error('[OutboxDispatcher] Error dispatching outbox row', row.id, err.message);
      await outboxService.markFailed(row.id, err.message).catch(() => {});
    }
  }
  try {
    const competitionEngineWorker = require('../services/competition/competitionEngine.worker');
    if (typeof competitionEngineWorker.nudge === 'function') {
      competitionEngineWorker.nudge();
    }
  } catch (_) {
    // Ignore circular/optional nudge errors
  }
  return rows.length;
}

function nextPollDelayMs() {
  if (idleStreak <= 0) return POLL_INTERVAL_MS;
  const backedOff = POLL_INTERVAL_MS * (2 ** Math.min(idleStreak, 6));
  return Math.max(POLL_INTERVAL_MS, Math.min(MAX_IDLE_INTERVAL_MS, backedOff));
}

/**
 * Schedule the next poll (backs off when idle to conserve Serverless DB Request Units).
 */
function scheduleNext(customDelayMs) {
  if (!running) return;
  if (timerId) {
    clearTimeout(timerId);
    timerId = null;
  }
  const delay = typeof customDelayMs === 'number' ? customDelayMs : nextPollDelayMs();
  timerId = setTimeout(async () => {
    timerId = null;
    activeBatchPromise = (async () => {
      try {
        const count = await processBatch();
        idleStreak = count > 0 ? 0 : Math.min(idleStreak + 1, 6);
      } catch (err) {
        idleStreak = Math.min(idleStreak + 1, 6);
        console.error('[OutboxDispatcher] Unexpected error in processBatch', err.message);
      } finally {
        activeBatchPromise = null;
      }
    })();

    try {
      await activeBatchPromise;
    } finally {
      scheduleNext();
    }
  }, delay);
}

/**
 * Wake up immediately when an outbox event is enqueued in-process.
 * No-op when the background worker is not started (e.g. unit tests).
 */
function nudge() {
  if (!running) return;
  idleStreak = 0;
  if (!activeBatchPromise) {
    scheduleNext(40);
  }
}

/**
 * Start the dispatcher.
 */
function start() {
  if (running) return;
  running = true;
  idleStreak = 0;
  lastHeartbeatAt = new Date();
  console.log(`[OutboxDispatcher] Started (baseInterval=${POLL_INTERVAL_MS}ms, maxIdle=${MAX_IDLE_INTERVAL_MS}ms, batch=${BATCH_SIZE})`);
  scheduleNext(POLL_INTERVAL_MS);
}

/**
 * Graceful shutdown — waits for current batch to finish.
 */
async function stop(timeoutMs = 10000) {
  running = false;
  if (timerId) {
    clearTimeout(timerId);
    timerId = null;
  }
  if (activeBatchPromise) {
    console.log('[OutboxDispatcher] Awaiting in-flight batch completion before stop...');
    const timeout = new Promise((resolve) => setTimeout(resolve, timeoutMs));
    await Promise.race([activeBatchPromise, timeout]);
  }
  console.log('[OutboxDispatcher] Stopped');
}

// Expose processBatch and getStatus for testing and health monitoring
module.exports = { start, stop, nudge, processBatch, getStatus };
