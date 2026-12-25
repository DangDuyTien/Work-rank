const http = require('http');
const { Server } = require('socket.io');
const app = require('./app');
const env = require('./config/env');
const socketOptions = require('./config/socket');
const registerSockets = require('./sockets');
const { sequelize } = require('./models');
const competitionRealtime = require('./services/competition/competitionRealtime.service');
const { ensureYouTubeSchema } = require('./services/youtube/youtubeSchemaCheck');
const { ensureTypingSchema } = require('./services/typingSchemaCheck');
const { ensureDrawingSchema } = require('./services/drawingSchemaCheck');
const { resolveStorageConfig } = require('./config/storage');
const youtubeSyncWorker = require('./workers/youtubeSync.worker');
const keepAliveWorker = require('./workers/keepAlive.worker');
const competitionEngineWorker = require('./services/competition/competitionEngine.worker');
const outboxDispatcherWorker = require('./workers/outboxDispatcher.worker');

let serverInstance = null;
let ioInstance = null;
let isShuttingDown = false;
let drawingCleanupTimer;

/**
 * Log trạng thái cấu hình lưu trữ ảnh khi khởi động.
 * Không bao giờ log secret — chỉ tên biến còn thiếu.
 *
 * Production thiếu cấu hình: server vẫn chạy (để các module khác không sập) nhưng
 * endpoint upload Drawing fail-closed với 503 — không fallback về local disk.
 */
function logStorageReadiness() {
  const status = resolveStorageConfig();
  if (status.ok) {
    console.log(`[Storage] Drawing image storage ready (provider=${status.provider}).`);
    return;
  }
  console.error(
    '[Storage] CẤU HÌNH LƯU TRỮ ẢNH KHÔNG HỢP LỆ — upload Drawing sẽ bị từ chối (fail-closed).'
  );
  for (const message of status.errors) console.error(`[Storage]  - ${message}`);
  if (status.missingEnv.length > 0) {
    console.error(`[Storage]  Thiếu biến: ${status.missingEnv.join(', ')}`);
  }
}

async function start() {
  await sequelize.authenticate();
  logStorageReadiness();
  await ensureYouTubeSchema(sequelize);
  await ensureTypingSchema(sequelize);
  await ensureDrawingSchema(sequelize);
  await require('./services/arcadeSchemaCheck').ensureArcadeSchema(sequelize);
  const server = http.createServer(app);
  serverInstance = server;
  const io = new Server(server, socketOptions);
  ioInstance = io;
  app.set('io', io);
  competitionRealtime.setIo(io);
  const typingRealtime = require('./services/typingRealtime.service');
  typingRealtime.setIo(io);
  youtubeSyncWorker.setIo(io);
  youtubeSyncWorker.startPeriodicSync();
  keepAliveWorker.startKeepAlive();

  // ─── Competition & Outbox Workers Lifecycle ──────────────────────────────
  const competitionWorkerEnabled = process.env.COMPETITION_WORKER_ENABLED !== 'false' && process.env.NODE_ENV !== 'test';
  const outboxWorkerEnabled = process.env.OUTBOX_WORKER_ENABLED !== 'false' && process.env.NODE_ENV !== 'test';

  if (competitionWorkerEnabled) {
    // Quarantine any known audit test poison events before starting consumer
    await competitionEngineWorker.quarantineKnownPoisonEvents().catch((err) => {
      console.warn('[Server] Competition quarantine warning:', err.message);
    });
    competitionEngineWorker.start();
  }

  if (outboxWorkerEnabled) {
    outboxDispatcherWorker.start();
  }

  registerSockets(io);

  // ─── Private Media (isolated owner-only capability) ───────────────────────
  // Own namespace, own authorization. Failure here must never block startup of
  // the rest of Work Rank, and it must never fall back to a permissive mode.
  try {
    await require('./services/privateMedia/session.service').ensureAutoplayColumn(sequelize);
    await require('./services/privateMedia/listenStats.service').ensureListenStatsSchema(sequelize);
    await require('./services/privateMedia/market.service').ensureMarketSchema(sequelize);
    require('./sockets/privateMedia').registerPrivateMediaNamespace(io);
    const accessService = require('./services/privateMedia/access.service');
    const ownerUserId = await accessService.resolveOwnerUserId({ force: true });
    if (ownerUserId) {
      console.log(`[PrivateMedia] Owner resolved to Work Rank user #${ownerUserId}.`);
    } else {
      console.warn('[PrivateMedia] Owner unresolved — capability is denied for everyone (fail-closed).');
    }
    if (process.env.NODE_ENV !== 'test') {
      require('./services/privateMedia/telegram.service').start().catch((error) => {
        console.warn('[PrivateMedia] Telegram bot not started:', error.message);
      });
    }
    // Curated playlists are data, not code: load the reviewed catalog once so a
    // fresh deployment has "Vịt Độ Mixi" and Conan without any manual step.
    // Failure is non-fatal — the capability keeps working without the catalog.
    try {
      const applied = await require('./services/privateMedia/playlist.service').seedCuratedCatalog();
      if (applied.length) {
        console.log(`[PrivateMedia] Curated catalog ready: ${applied.map((entry) => `${entry.slug}=${entry.items}`).join(', ')}`);
      }
    } catch (error) {
      console.warn('[PrivateMedia] Curated catalog not loaded:', error.message);
    }
  } catch (error) {
    console.error('[PrivateMedia] Initialization failed (capability stays denied):', error.message);
  }

  const retryDrawingDeletes = () => require('./services/drawing.service').retryPendingDeletes().then((ids) => {
    for (const drawingId of ids) io.emit('drawing:deleted', { drawingId });
  }).catch((err) => console.warn('[Drawing cleanup]', err.message));
  await retryDrawingDeletes();
  drawingCleanupTimer = setInterval(retryDrawingDeletes, 15 * 60 * 1000);
  drawingCleanupTimer.unref();
  server.listen(env.port, '0.0.0.0', () => {
    console.log(`WorkRank backend listening on 0.0.0.0:${env.port}`);
  });
}

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  clearInterval(drawingCleanupTimer);
  require('./services/arcade.service').stop();
  console.log(`[Server] Received ${signal}. Starting graceful shutdown...`);

  // 1. Stop background workers and await in-flight batches
  try {
    await Promise.allSettled([
      competitionEngineWorker.stop(),
      outboxDispatcherWorker.stop(),
      Promise.resolve(youtubeSyncWorker.stopPeriodicSync?.()),
      require('./services/privateMedia/telegram.service').stop(),
    ]);
    console.log('[Server] Background workers stopped.');
  } catch (workerErr) {
    console.error('[Server] Error stopping workers:', workerErr.message);
  }

  // 2. Close Socket.IO & HTTP server
  try {
    if (ioInstance) {
      ioInstance.close();
    }
    if (serverInstance) {
      await new Promise((resolve) => serverInstance.close(resolve));
      console.log('[Server] HTTP and Socket.IO server closed.');
    }
  } catch (netErr) {
    console.error('[Server] Error closing server:', netErr.message);
  }

  // 3. Close database connection pool
  try {
    await sequelize.close();
    console.log('[Server] Database connection closed.');
  } catch (dbErr) {
    console.error('[Server] Error closing database connection:', dbErr.message);
  }

  console.log('[Server] Graceful shutdown completed.');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

if (require.main === module) {
  start().catch((error) => {
    console.error('Failed to start server', error);
    process.exit(1);
  });
}

module.exports = { start, shutdown };
