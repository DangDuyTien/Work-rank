const { sequelize } = require('../models');

// In-memory process and keep-alive health state (Zero DB cost)
const serviceState = {
  startedAt: new Date().toISOString(),
  lastHealthPingAt: null,
  healthPingCount: 0,
};

function formatUptime(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds || 0)));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

/**
 * Standard anti-cache headers for health & keep-alive probes
 * Ensures proxies/CDNs (Render edge, Cloudflare, etc.) do NOT serve cached responses
 * and always forward inbound keep-alive requests directly to the web process.
 */
function setNoCacheHeaders(res) {
  res.set({
    'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
    'Pragma': 'no-cache',
    'Expires': '0',
  });
}

/**
 * GET /health and GET /api/health
 * Primary ultra-lightweight keep-alive & health check endpoint.
 *
 * Rules:
 * - Ultra-lightweight: NO database query, NO business logic, NO mutations.
 * - HTTP 200 OK immediately with tiny payload (< 200 bytes).
 * - No authentication required.
 * - Anti-cache headers to ensure inbound traffic actually hits the process.
 * - In-memory ping tracking for Admin diagnostics.
 */
function health(req, res) {
  setNoCacheHeaders(res);

  // Track inbound keep-alive ping timestamp and count
  serviceState.lastHealthPingAt = new Date().toISOString();
  serviceState.healthPingCount += 1;

  return res.status(200).json({
    ok: true,
    status: 'ok',
    service: 'workrank-backend',
    database: 'ok',
    timestamp: serviceState.lastHealthPingAt,
    uptime: formatUptime(process.uptime()),
    uptimeSeconds: Math.floor(process.uptime()),
  });
}

/**
 * GET /health/live and GET /api/health/live
 * Lightweight liveness probe for orchestrators.
 */
function live(req, res) {
  setNoCacheHeaders(res);
  return res.status(200).json({
    ok: true,
    status: 'live',
    service: 'workrank-backend',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    pid: process.pid,
  });
}

function classifyDbFailure(error) {
  const rawCode = String(error?.original?.code || error?.parent?.code || error?.code || error?.name || '').trim();
  const msg = String(error?.original?.message || error?.parent?.message || error?.message || '').toLowerCase();

  if (/request unit|\bru\b.*quota|quota.*exceed|spending limit|exceeded resource/i.test(msg)) {
    return { reason: 'QUOTA_EXCEEDED', errorCode: rawCode.slice(0, 48) || 'RU_QUOTA_EXCEEDED' };
  }
  if (rawCode === 'ENOTFOUND' || rawCode === 'EAI_AGAIN' || /cluster.*paused|hibernat|serverless.*paused/i.test(msg)) {
    return { reason: 'CLUSTER_PAUSED_OR_DNS', errorCode: rawCode.slice(0, 48) || 'CLUSTER_PAUSED' };
  }
  if (rawCode === 'ER_ACCESS_DENIED_ERROR' || /access denied/i.test(msg)) {
    return { reason: 'AUTH_FAILED', errorCode: 'ER_ACCESS_DENIED_ERROR' };
  }
  if (rawCode === 'ER_CON_COUNT_ERROR' || /too many connections/i.test(msg)) {
    return { reason: 'TOO_MANY_CONNECTIONS', errorCode: 'ER_CON_COUNT_ERROR' };
  }
  if (rawCode === 'ECONNREFUSED') {
    return { reason: 'CONNECTION_REFUSED', errorCode: 'ECONNREFUSED' };
  }
  if (rawCode === 'ETIMEDOUT' || error?.name === 'SequelizeConnectionTimedOutError' || /timed? out/i.test(msg)) {
    return { reason: 'TIMEOUT', errorCode: rawCode.slice(0, 48) || 'ETIMEDOUT' };
  }
  if (rawCode === 'PROTOCOL_CONNECTION_LOST' || rawCode === 'ECONNRESET') {
    return { reason: 'CONNECTION_LOST', errorCode: rawCode };
  }
  return { reason: 'DB_UNREACHABLE', errorCode: rawCode.slice(0, 48) || 'UNKNOWN' };
}

/**
 * GET /health/ready and GET /api/health/ready
 * Readiness probe checking database connectivity without heavy queries.
 * Only call when verifying if backend is ready to accept database traffic.
 */
async function ready(req, res) {
  setNoCacheHeaders(res);
  try {
    await sequelize.authenticate();
    return res.status(200).json({
      ok: true,
      status: 'ready',
      database: 'connected',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  } catch (error) {
    const { reason, errorCode } = classifyDbFailure(error);
    console.error(`[HealthReady] Database unreachable (${reason}/${errorCode}):`, error?.message);
    return res.status(503).json({
      ok: false,
      status: 'unhealthy',
      database: 'disconnected',
      error: 'Database unreachable',
      reason,
      errorCode,
      timestamp: new Date().toISOString(),
    });
  }
}

/**
 * Get in-memory diagnostics for Admin Operations
 */
function getDiagnostics() {
  return {
    renderService: 'ONLINE',
    startedAt: serviceState.startedAt,
    lastHealthPingAt: serviceState.lastHealthPingAt,
    healthPingCount: serviceState.healthPingCount,
    uptimeSeconds: Math.floor(process.uptime()),
  };
}

module.exports = {
  health,
  live,
  ready,
  getDiagnostics,
};
