import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Flame, Trophy } from 'lucide-react';
import DefaultAvatar from '../DefaultAvatar';
import { FlipList, SegmentedControl, Skeleton, TabTransition } from '../ui';
import { usePrivateMedia } from '../../context/PrivateMediaContext';
import { useAuth } from '../../context/AuthContext';
import { privateMediaApi } from '../../services/privateMediaApi';

const SCOPE_OPTIONS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'today', label: 'Hôm nay' },
  { key: 'streak', label: 'Chuỗi' },
];

export function formatListenDuration(totalSeconds) {
  const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (sec < 60) return `${sec}s`;
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hours > 0) return minutes > 0 ? `${hours}g ${minutes}p` : `${hours}g`;
  if (sec < 300 && rem > 0) return `${minutes}p ${rem}s`;
  return `${minutes}p`;
}

function shortDayVi(day) {
  const parts = String(day || '').split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}` : day;
}

function streakTierClass(days) {
  if (days >= 7) return ' is-tier-3';
  if (days >= 3) return ' is-tier-2';
  return '';
}

/**
 * CHUỖI NGHE & BẢNG XẾP HẠNG THỜI LƯỢNG
 *
 * Compact, refined streak card (current streak, record, 7-day calendar strip,
 * daily qualification progress) + 3-scope leaderboard (All / Today / Streak).
 * Follows WorkRank smooth-motion rules: scaleX bar fills, FlipList ranking
 * transitions, TabTransition on scope switch, and explicit socket cleanup.
 */
export default function ListeningStats() {
  const { user } = useAuth();
  const { socket, session, socketConnected, entitled } = usePrivateMedia();
  const [scope, setScope] = useState('all');
  const [data, setData] = useState(null);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  const [tickNow, setTickNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const hasDataRef = useRef(false);

  const load = useCallback(async (targetScope = scope, { silent = false } = {}) => {
    if (!entitled) return;
    if (!silent && !hasDataRef.current) setLoading(true);
    try {
      const result = await privateMediaApi.getListenStats({ scope: targetScope, limit: 10 });
      hasDataRef.current = true;
      setData(result);
      setFetchedAt(Date.now());
    } catch {
      // Keep the last valid snapshot rather than flashing an error card.
    } finally {
      setLoading(false);
    }
  }, [entitled, scope]);

  useEffect(() => {
    load(scope, { silent: hasDataRef.current });
  }, [scope, load]);

  // Refresh when the server flushes new listening seconds.
  useEffect(() => {
    if (!socket) return undefined;
    const onUpdated = () => load(scope, { silent: true });
    socket.on('private-media:listen-stats-updated', onUpdated);
    return () => {
      socket.off('private-media:listen-stats-updated', onUpdated);
    };
  }, [socket, scope, load]);

  // Periodic background refresh while tab is visible.
  useEffect(() => {
    if (!entitled) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load(scope, { silent: true });
    }, 20_000);
    return () => clearInterval(timer);
  }, [entitled, scope, load]);

  const anyLive = (session?.status === 'PLAYING' && Boolean(session?.video))
    || (data?.leaderboard || []).some((entry) => entry.isListening);
  useEffect(() => {
    if (!anyLive) return undefined;
    setTickNow(Date.now());
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setTickNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [anyLive]);

  const elapsedSec = Math.max(0, Math.min(59, Math.floor((tickNow - fetchedAt) / 1000)));

  const me = data?.me || {
    todaySeconds: 0,
    totalSeconds: 0,
    currentStreak: 0,
    longestStreak: 0,
    activeToday: false,
    recentDays: [],
    rank: null,
  };
  const leaderboard = data?.leaderboard || [];
  const streakMin = data?.streakMinSeconds || 30;
  const remainingToday = Math.max(0, streakMin - (me.todaySeconds || 0));
  const todayProgress = Math.min(1, Math.max(0, (me.todaySeconds || 0) / streakMin));
  const recentDays = Array.isArray(me.recentDays) ? me.recentDays : [];

  const isStreakScope = scope === 'streak';
  const metricOf = (entry) => (
    isStreakScope
      ? (entry.currentStreak || entry.longestStreak || 0)
      : scope === 'today'
        ? (entry.todaySeconds || 0)
        : (entry.totalSeconds || 0)
  );
  const maxMetric = Math.max(1, leaderboard.length ? metricOf(leaderboard[0]) : 0);

  return (
    <section className="pm-stats" aria-label="Chuỗi nghe và xếp hạng thời lượng">
      <header className="pm-stats__head">
        <h2>
          <Trophy size={15} aria-hidden="true" />
          Nghe lâu nhất
        </h2>
        <SegmentedControl
          ariaLabel="Phạm vi xếp hạng nghe"
          value={scope}
          onChange={setScope}
          options={SCOPE_OPTIONS}
        />
      </header>

      <div className={`pm-streak-card${me.currentStreak > 0 ? ' is-active' : ''}${streakTierClass(me.currentStreak)}`} aria-label="Chuỗi nghe của bạn">
        <div className="pm-streak-card__top">
          <div className="pm-streak-card__hero">
            <span className="pm-streak-card__emblem" aria-hidden="true">
              <Flame size={16} />
            </span>
            <div className="pm-streak-card__copy">
              <strong>{me.currentStreak} ngày</strong>
              <span>Kỷ lục {me.longestStreak} ngày</span>
            </div>
          </div>
          <span className={`pm-streak-card__status${me.activeToday ? ' is-done' : ''}`}>
            {me.activeToday ? (
              <>
                <Check size={11} aria-hidden="true" /> Đã giữ hôm nay
              </>
            ) : me.todaySeconds > 0 ? (
              `Còn ${remainingToday}s`
            ) : (
              'Chưa giữ hôm nay'
            )}
          </span>
        </div>

        {!me.activeToday && me.todaySeconds > 0 && (
          <span className="pm-streak-card__progress" aria-hidden="true">
            <i style={{ transform: `scaleX(${todayProgress})` }} />
          </span>
        )}

        {recentDays.length > 0 && (
          <div className="pm-streak-week" role="list" aria-label="7 ngày nghe gần nhất">
            {recentDays.map((day) => {
              const title = `${shortDayVi(day.day)} · ${day.seconds > 0 ? formatListenDuration(day.seconds) : 'Chưa nghe'}${day.qualified ? ' (đạt chuỗi)' : ''}`;
              return (
                <div
                  key={day.day}
                  role="listitem"
                  className={`pm-streak-day${day.qualified ? ' is-hit' : ''}${day.isToday ? ' is-today' : ''}${!day.qualified && day.seconds > 0 ? ' is-partial' : ''}`}
                  title={title}
                >
                  <span className="pm-streak-day__dot" aria-hidden="true">
                    {day.qualified && <Check size={10} strokeWidth={3} />}
                  </span>
                  <span className="pm-streak-day__label">{day.label}</span>
                </div>
              );
            })}
          </div>
        )}

        <div className="pm-streak-card__totals">
          <div>
            <span>Hôm nay</span>
            <strong>{formatListenDuration(me.todaySeconds)}</strong>
          </div>
          <div>
            <span>Tổng nghe</span>
            <strong>{formatListenDuration(me.totalSeconds)}</strong>
          </div>
        </div>
      </div>

      <TabTransition key={scope} minHeight={96}>
        {loading && !data ? (
          <div className="pm-stats__skeleton" aria-busy="true">
            <Skeleton height={30} radius={6} />
            <Skeleton height={30} radius={6} />
          </div>
        ) : leaderboard.length === 0 ? (
          <p className="pm-stats__empty">
            {scope === 'today'
              ? 'Hôm nay chưa ai có thời lượng nghe.'
              : isStreakScope
                ? 'Chưa có ai lập chuỗi nghe. Nghe ít nhất 30s để bắt đầu.'
                : 'Chưa có dữ liệu nghe. Bật phát nhạc để bắt đầu tính chuỗi.'}
          </p>
        ) : (
          <FlipList className="pm-stats__list" resetKey={scope} role="list" aria-label="Bảng xếp hạng người nghe">
            {leaderboard.map((entry) => {
              const mine = Number(entry.userId) === Number(user?.id);
              const live = Boolean(entry.isListening) || (mine && session?.status === 'PLAYING' && Boolean(session?.video));
              const rawValue = metricOf(entry);
              const value = !isStreakScope && live ? rawValue + elapsedSec : rawValue;
              const ratio = Math.min(1, Math.max(0.05, value / maxMetric));
              return (
                <div
                  key={entry.userId}
                  role="listitem"
                  className={`pm-stats__row${mine ? ' is-mine' : ''}${entry.rank === 1 ? ' is-top' : ''}`}
                >
                  <span className="pm-stats__rank">{entry.rank}</span>
                  <span className="pm-leader-avatar">
                    <DefaultAvatar
                      src={entry.avatarUrl}
                      name={entry.name}
                      userId={entry.userId}
                      size={26}
                      shape="circle"
                      alt={entry.name}
                    />
                    {live && <i className="pm-live-dot is-ring" title="Đang nghe trực tiếp" />}
                  </span>
                  <div className="pm-stats__who">
                    <div className="pm-stats__line">
                      <span className="pm-stats__name" title={entry.name}>
                        {mine ? 'Bạn' : entry.name}
                      </span>
                      {!isStreakScope && entry.currentStreak > 0 && (
                        <span
                          className={`pm-stats__streak${streakTierClass(entry.currentStreak)}`}
                          title={`Chuỗi ${entry.currentStreak} ngày liên tiếp · Kỷ lục ${entry.longestStreak} ngày`}
                        >
                          <Flame size={10} aria-hidden="true" />
                          {entry.currentStreak}
                        </span>
                      )}
                      {isStreakScope && entry.longestStreak > entry.currentStreak && (
                        <span className="pm-stats__record" title={`Kỷ lục ${entry.longestStreak} ngày`}>
                          max {entry.longestStreak}
                        </span>
                      )}
                    </div>
                    <span className="pm-stats__bar" aria-hidden="true">
                      <i style={{ transform: `scaleX(${ratio})` }} />
                    </span>
                  </div>
                  <div className="pm-stats__right">
                    <strong className="pm-stats__time">
                      {isStreakScope ? `${entry.currentStreak} ngày` : formatListenDuration(value)}
                    </strong>
                    {entry.balance > 0 && (
                      <small className="pm-stats__money">{Math.round(entry.balance).toLocaleString('vi-VN')}đ</small>
                    )}
                  </div>
                </div>
              );
            })}
          </FlipList>
        )}
      </TabTransition>

      <p className="pm-stats__note">
        {!socketConnected ? 'Đang kết nối lại… · ' : ''}
        Nghe ≥ {streakMin}s mỗi ngày (giờ VN) để nối chuỗi.
      </p>
    </section>
  );
}
