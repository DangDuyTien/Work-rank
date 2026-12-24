'use strict';

/**
 * PRIVATE MEDIA — LISTENING STREAK & DURATION LEADERBOARD
 *
 * Tracks how long each entitled account actually listens (in seconds, derived
 * strictly from the server clock between live `PLAYING` heartbeats) and computes
 * consecutive daily streaks in Vietnam time (`Asia/Ho_Chi_Minh`).
 *
 * Anti-inflation guarantees:
 *   - Only `playerState === 1` (YouTube PLAYING) counts.
 *   - Client-sent durations/deltas are ignored; elapsed time uses `Date.now()`.
 *   - Gaps longer than MAX_PULSE_GAP_MS (sleep, pause, disconnect) reset the
 *     baseline instead of crediting idle time.
 *   - Writes are buffered per user in memory and flushed every FLUSH_INTERVAL_MS,
 *     on disconnect, on day change, and before reading stats.
 */

const { Op } = require('sequelize');
const {
  User,
  PrivateMediaListenDay: ListenDay,
  PrivateMediaListenStat: ListenStat,
} = require('../../models');
const transaction = require('../typingTransaction');
const chatTime = require('./chatTime');
const realtime = require('./realtime.service');

const STREAK_MIN_SECONDS = 30;
const MIN_PULSE_GAP_MS = 1_500;
const MAX_PULSE_GAP_MS = 15_000;
const FLUSH_SECONDS_THRESHOLD = 15;
const YT_PLAYING = 1;

// userId -> { lastAt, pendingMs, day, lastBroadcastAt }
const buffers = new Map();

/** True if this account sent a live PLAYING heartbeat within MAX_PULSE_GAP_MS. */
function isUserListeningNow(userId, now = Date.now()) {
  const buf = buffers.get(Number(userId));
  if (!buf || buf.lastAt == null) return false;
  return (now - buf.lastAt) <= MAX_PULSE_GAP_MS;
}

/** Whole unflushed listening seconds currently buffered in memory for a user. */
function pendingSecondsFor(userId) {
  const buf = buffers.get(Number(userId));
  if (!buf || buf.pendingMs < 1000) return 0;
  return Math.floor(buf.pendingMs / 1000);
}
function previousDayKey(day) {
  const prevInstant = new Date(chatTime.dayStartsAt(day).getTime() - 1000);
  return chatTime.dayKey(prevInstant);
}

const VN_WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** Build the ordered list of the last `count` Vietnam calendar days ending at `today`. */
function lastNDays(today, count = 7) {
  const days = [];
  let cursor = today;
  for (let i = 0; i < count; i += 1) {
    days.unshift(cursor);
    cursor = previousDayKey(cursor);
  }
  return days;
}

function shortWeekdayVi(day) {
  // Noon VN avoids any midnight edge when reading UTC day-of-week.
  const date = new Date(`${day}T12:00:00${chatTime.VN_OFFSET}`);
  return VN_WEEKDAYS[date.getUTCDay()] || '';
}

/**
 * Compute the streak value to DISPLAY right now. If the user's last qualifying
 * day is older than yesterday, their active streak has expired even before
 * their next listening session writes to the database.
 */
function effectiveStreak(stat, today = chatTime.dayKey()) {
  if (!stat?.lastListenDay) return 0;
  const yesterday = previousDayKey(today);
  if (stat.lastListenDay === today || stat.lastListenDay === yesterday) {
    return Number(stat.currentStreak) || 0;
  }
  return 0;
}

/**
 * Compute the updated streak fields when a user qualifies on `day` (reaches
 * >= STREAK_MIN_SECONDS on that Vietnam calendar day).
 */
function nextStreakState(stat, day) {
  const prevDay = stat?.lastListenDay || null;
  const prevCurrent = Number(stat?.currentStreak) || 0;
  const prevLongest = Number(stat?.longestStreak) || 0;

  let currentStreak;
  if (prevDay === day) {
    currentStreak = Math.max(1, prevCurrent);
  } else if (prevDay === previousDayKey(day)) {
    currentStreak = prevCurrent + 1;
  } else {
    currentStreak = 1;
  }

  return {
    currentStreak,
    longestStreak: Math.max(prevLongest, currentStreak),
    lastListenDay: day,
  };
}

/**
 * Record one live playback heartbeat from an active player socket.
 * Returns `{ creditedSeconds, flushed }`.
 */
async function recordHeartbeat({ userId, playerState, room = 'private', now = Date.now() }) {
  const uid = Number(userId);
  if (!uid) return { creditedSeconds: 0, flushed: false };

  const state = Number(playerState);
  let buf = buffers.get(uid);

  // Anything other than PLAYING resets the clock baseline so pause/buffering
  // never accumulates fake duration.
  if (state !== YT_PLAYING) {
    if (buf) {
      buf.lastAt = null;
      if (buf.pendingMs >= 1000) {
        const flushed = await flushUser(uid, now);
        return { creditedSeconds: 0, flushed };
      }
    }
    return { creditedSeconds: 0, flushed: false };
  }

  const today = chatTime.dayKey(new Date(now));
  const normalizedRoom = room === 'shared' ? 'shared' : 'private';
  if (!buf) {
    buf = { lastAt: now, pendingMs: 0, day: today, room: normalizedRoom, lastBroadcastAt: 0 };
    buffers.set(uid, buf);
    return { creditedSeconds: 0, flushed: false };
  }

  // Day rolled over while listening: flush yesterday's buffer first.
  if (buf.day !== today) {
    await flushUser(uid, now);
    buf = { lastAt: now, pendingMs: 0, day: today, room: normalizedRoom, lastBroadcastAt: buf.lastBroadcastAt };
    buffers.set(uid, buf);
    return { creditedSeconds: 0, flushed: true };
  }

  buf.room = normalizedRoom;

  if (buf.lastAt == null) {
    buf.lastAt = now;
    return { creditedSeconds: 0, flushed: false };
  }

  const gap = now - buf.lastAt;
  buf.lastAt = now;
  if (gap < MIN_PULSE_GAP_MS || gap > MAX_PULSE_GAP_MS) {
    return { creditedSeconds: 0, flushed: false };
  }

  buf.pendingMs += gap;
  const pendingSeconds = Math.floor(buf.pendingMs / 1000);
  if (pendingSeconds >= FLUSH_SECONDS_THRESHOLD) {
    const flushed = await flushUser(uid, now);
    return { creditedSeconds: pendingSeconds, flushed };
  }
  return { creditedSeconds: Math.floor(gap / 1000), flushed: false };
}

/** Commit one user's pending whole seconds to the database. */
async function flushUser(userId, now = Date.now()) {
  const uid = Number(userId);
  const buf = buffers.get(uid);
  if (!buf) return false;

  const wholeSeconds = Math.floor(buf.pendingMs / 1000);
  if (wholeSeconds <= 0) return false;

  const day = buf.day || chatTime.dayKey(new Date(now));
  const room = buf.room || 'private';
  buf.pendingMs -= wholeSeconds * 1000;

  await creditListeningSeconds({ userId: uid, day, seconds: wholeSeconds, room });

  if (now - (buf.lastBroadcastAt || 0) >= 20_000) {
    buf.lastBroadcastAt = now;
    realtime.broadcastListenStatsUpdated?.();
  }
  return true;
}

/** Reset heartbeat baseline on disconnect after flushing any pending seconds. */
async function onUserDisconnect(userId) {
  const uid = Number(userId);
  const buf = buffers.get(uid);
  if (!buf) return false;
  buf.lastAt = null;
  const flushed = await flushUser(uid);
  if (buf.pendingMs < 1000) buffers.delete(uid);
  return flushed;
}

/**
 * Atomically add `seconds` to `(userId, day)` and update total + daily streak.
 * Exported directly so tests can seed multi-day listening histories cleanly.
 */
async function creditListeningSeconds({ userId, day = chatTime.dayKey(), seconds, room = 'private' }) {
  const uid = Number(userId);
  const delta = Math.max(0, Math.round(Number(seconds) || 0));
  if (!uid || !delta || !chatTime.isDayKey(day)) return null;

  const updated = await transaction(async (t) => {
    const [dayRow] = await ListenDay.findOrCreate({
      where: { userId: uid, day },
      defaults: { seconds: 0 },
      transaction: t,
    });
    const nextDaySeconds = (Number(dayRow.seconds) || 0) + delta;
    await dayRow.update({ seconds: nextDaySeconds }, { transaction: t });

    const [stat] = await ListenStat.findOrCreate({
      where: { userId: uid },
      defaults: { totalSeconds: 0, currentStreak: 0, longestStreak: 0, lastListenDay: null },
      transaction: t,
    });

    const patch = {
      totalSeconds: (Number(stat.totalSeconds) || 0) + delta,
    };

    if (nextDaySeconds >= STREAK_MIN_SECONDS) {
      Object.assign(patch, nextStreakState(stat, day));
    }

    await stat.update(patch, { transaction: t });
    return {
      userId: uid,
      day,
      daySeconds: nextDaySeconds,
      totalSeconds: patch.totalSeconds,
      currentStreak: patch.currentStreak ?? Number(stat.currentStreak) ?? 0,
      longestStreak: patch.longestStreak ?? Number(stat.longestStreak) ?? 0,
      lastListenDay: patch.lastListenDay ?? stat.lastListenDay ?? null,
    };
  });

  // Credit 200đ/min listening reward outside the stats lock (best-effort).
  if (updated) {
    await require('./market.service').creditListeningReward({
      userId: uid,
      seconds: delta,
      currentStreak: updated.currentStreak,
      room,
    }).catch(() => {});
  }
  return updated;
}

/** Return the leaderboard + caller's personal summary (including 7-day streak strip). */
async function getLeaderboard({ userId, scope = 'all', limit = 20, now = new Date() } = {}) {
  const uid = Number(userId) || 0;
  const normalizedScope = scope === 'today' ? 'today' : scope === 'streak' ? 'streak' : 'all';
  const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const today = chatTime.dayKey(now);
  const recentDayKeys = lastNDays(today, 7);

  // Flush the caller's own buffer first so their own stats are immediate.
  if (uid && buffers.has(uid)) {
    await flushUser(uid, now instanceof Date ? now.getTime() : Date.now()).catch(() => {});
  }

  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const { PrivateMediaWallet: Wallet } = require('../../models');
  const [allStats, todayDays, myRecentRows, wallets] = await Promise.all([
    ListenStat.findAll({
      where: { totalSeconds: { [Op.gt]: 0 } },
    }),
    ListenDay.findAll({
      where: { day: today, seconds: { [Op.gt]: 0 } },
    }),
    uid
      ? ListenDay.findAll({
        where: { userId: uid, day: { [Op.in]: recentDayKeys } },
      })
      : Promise.resolve([]),
    Wallet.findAll().catch(() => []),
  ]);
  const walletMap = new Map((wallets || []).map((w) => [Number(w.userId), Number(w.balance) || 0]));

  const myRecentMap = new Map(myRecentRows.map((row) => [row.day, Number(row.seconds) || 0]));
  const recentDays = recentDayKeys.map((day) => {
    const seconds = myRecentMap.get(day) || 0;
    return {
      day,
      label: shortWeekdayVi(day),
      seconds,
      qualified: seconds >= STREAK_MIN_SECONDS,
      isToday: day === today,
    };
  });

  const todayMap = new Map(todayDays.map((row) => [Number(row.userId), Number(row.seconds) || 0]));
  const statMap = new Map(allStats.map((row) => [Number(row.userId), row]));
  const userIds = [...new Set([...statMap.keys(), ...todayMap.keys()])];

  const users = userIds.length
    ? await User.findAll({
      where: { id: { [Op.in]: userIds } },
      attributes: ['id', 'name', 'avatarUrl'],
    })
    : [];
  const userMap = new Map(users.map((u) => [Number(u.id), u]));

  const entries = userIds.map((id) => {
    const stat = statMap.get(id);
    const u = userMap.get(id);
    const pendingSec = pendingSecondsFor(id);
    const todaySeconds = (todayMap.get(id) || 0) + pendingSec;
    const totalSeconds = (Number(stat?.totalSeconds) || (todayMap.get(id) || 0)) + pendingSec;
    const currentStreak = effectiveStreak(stat, today);
    const longestStreak = Number(stat?.longestStreak) || currentStreak;
    return {
      userId: id,
      name: u?.name || `Thành viên #${id}`,
      avatarUrl: u?.avatarUrl || null,
      todaySeconds,
      totalSeconds,
      currentStreak,
      longestStreak,
      lastListenDay: stat?.lastListenDay || null,
      activeToday: todaySeconds >= STREAK_MIN_SECONDS,
      isListening: isUserListeningNow(id, nowMs),
      balance: walletMap.get(id) || 0,
    };
  });

  const filtered = normalizedScope === 'today'
    ? entries.filter((entry) => entry.todaySeconds > 0)
    : normalizedScope === 'streak'
      ? entries.filter((entry) => entry.currentStreak > 0 || entry.longestStreak > 0)
      : entries;

  if (normalizedScope === 'streak') {
    filtered.sort((a, b) => (
      (b.currentStreak - a.currentStreak)
      || (b.longestStreak - a.longestStreak)
      || (b.totalSeconds - a.totalSeconds)
      || (a.userId - b.userId)
    ));
  } else {
    const metricKey = normalizedScope === 'today' ? 'todaySeconds' : 'totalSeconds';
    filtered.sort((a, b) => (
      (b[metricKey] - a[metricKey])
      || (b.currentStreak - a.currentStreak)
      || (a.userId - b.userId)
    ));
  }

  const ranked = filtered.map((entry, index) => ({
    rank: index + 1,
    ...entry,
  }));

  const myRanked = ranked.find((entry) => entry.userId === uid);
  const myStat = statMap.get(uid);
  const me = {
    ...(myRanked || {
      rank: null,
      userId: uid,
      name: userMap.get(uid)?.name || null,
      avatarUrl: userMap.get(uid)?.avatarUrl || null,
      todaySeconds: todayMap.get(uid) || 0,
      totalSeconds: Number(myStat?.totalSeconds) || 0,
      currentStreak: effectiveStreak(myStat, today),
      longestStreak: Number(myStat?.longestStreak) || 0,
      lastListenDay: myStat?.lastListenDay || null,
      activeToday: (todayMap.get(uid) || 0) >= STREAK_MIN_SECONDS,
    }),
    recentDays,
  };

  return {
    day: today,
    scope: normalizedScope,
    streakMinSeconds: STREAK_MIN_SECONDS,
    me,
    leaderboard: ranked.slice(0, max),
  };
}

/** Additive schema guard for deployments where migrations have not run yet. */
async function ensureListenStatsSchema(sequelize) {
  try {
    await ListenDay.sync();
    await ListenStat.sync();
  } catch (err) {
    console.warn('[PrivateMedia] Listen stats schema warning (non-fatal):', err.message);
  }
}

/** Test seam: clear in-memory pulse buffers between test cases. */
function resetBuffers() {
  buffers.clear();
}

module.exports = {
  STREAK_MIN_SECONDS,
  MIN_PULSE_GAP_MS,
  MAX_PULSE_GAP_MS,
  FLUSH_SECONDS_THRESHOLD,
  effectiveStreak,
  nextStreakState,
  isUserListeningNow,
  pendingSecondsFor,
  recordHeartbeat,
  flushUser,
  onUserDisconnect,
  creditListeningSeconds,
  getLeaderboard,
  ensureListenStatsSchema,
  resetBuffers,
};
