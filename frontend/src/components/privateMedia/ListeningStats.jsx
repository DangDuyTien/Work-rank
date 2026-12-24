import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Flame, Trophy } from 'lucide-react';
import DefaultAvatar from '../DefaultAvatar';
import { FlipList, SegmentedControl, Skeleton, TabTransition } from '../ui';
import { usePrivateMedia } from '../../context/PrivateMediaContext';
import { useAuth } from '../../context/AuthContext';
import { privateMediaApi } from '../../services/privateMediaApi';

const SCOPE_OPTIONS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'today', label: 'Hôm nay' },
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

/**
 * CHUỖI NGHE & BẢNG XẾP HẠNG THỜI LƯỢNG
 *
 * Compact, neutral summary showing the caller's daily listening streak
 * (Asia/Ho_Chi_Minh), today/total listening time, and who has listened longest.
 * Follows WorkRank smooth-motion rules: scaleX bar fills, FlipList ranking
 * transitions, TabTransition on scope switch, and explicit socket cleanup.
 */
export default function ListeningStats() {
  const { user } = useAuth();
  const { socket, socketConnected, entitled } = usePrivateMedia();
  const [scope, setScope] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const hasDataRef = useRef(false);

  const load = useCallback(async (targetScope = scope, { silent = false } = {}) => {
    if (!entitled) return;
    if (!silent && !hasDataRef.current) setLoading(true);
    try {
      const result = await privateMediaApi.getListenStats({ scope: targetScope, limit: 10 });
      hasDataRef.current = true;
      setData(result);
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
    }, 30_000);
    return () => clearInterval(timer);
  }, [entitled, scope, load]);

  const me = data?.me || {
    todaySeconds: 0,
    totalSeconds: 0,
    currentStreak: 0,
    longestStreak: 0,
    rank: null,
  };
  const leaderboard = data?.leaderboard || [];
  const metricKey = scope === 'today' ? 'todaySeconds' : 'totalSeconds';
  const maxSeconds = Math.max(1, leaderboard[0]?.[metricKey] || 0);
  const streakMin = data?.streakMinSeconds || 30;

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

      <div className="pm-stats__me" aria-label="Thành tích nghe của bạn">
        <div
          className={`pm-stats__tile${me.currentStreak > 0 ? ' is-streak' : ''}`}
          title={`Kỷ lục: ${me.longestStreak} ngày liên tiếp (nghe tối thiểu ${streakMin}s/ngày)`}
        >
          <span className="pm-stats__label">
            <Flame size={12} aria-hidden="true" /> Chuỗi
          </span>
          <strong>{me.currentStreak} ngày</strong>
        </div>
        <div className="pm-stats__tile">
          <span className="pm-stats__label">Hôm nay</span>
          <strong>{formatListenDuration(me.todaySeconds)}</strong>
        </div>
        <div className="pm-stats__tile">
          <span className="pm-stats__label">Tổng nghe</span>
          <strong>{formatListenDuration(me.totalSeconds)}</strong>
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
              : 'Chưa có dữ liệu nghe. Bật phát nhạc để bắt đầu tính chuỗi.'}
          </p>
        ) : (
          <FlipList className="pm-stats__list" resetKey={scope} role="list" aria-label="Bảng xếp hạng người nghe lâu nhất">
            {leaderboard.map((entry) => {
              const mine = Number(entry.userId) === Number(user?.id);
              const value = entry[metricKey] || 0;
              const ratio = Math.min(1, Math.max(0.04, value / maxSeconds));
              return (
                <div
                  key={entry.userId}
                  role="listitem"
                  className={`pm-stats__row${mine ? ' is-mine' : ''}${entry.rank === 1 ? ' is-top' : ''}`}
                >
                  <span className="pm-stats__rank">{entry.rank}</span>
                  <DefaultAvatar
                    src={entry.avatarUrl}
                    name={entry.name}
                    userId={entry.userId}
                    size={26}
                    shape="circle"
                    alt={entry.name}
                  />
                  <div className="pm-stats__who">
                    <div className="pm-stats__line">
                      <span className="pm-stats__name" title={entry.name}>
                        {mine ? 'Bạn' : entry.name}
                      </span>
                      {entry.currentStreak > 0 && (
                        <span className="pm-stats__streak" title={`Chuỗi ${entry.currentStreak} ngày liên tiếp`}>
                          <Flame size={11} aria-hidden="true" />
                          {entry.currentStreak}
                        </span>
                      )}
                    </div>
                    <span className="pm-stats__bar" aria-hidden="true">
                      <i style={{ transform: `scaleX(${ratio})` }} />
                    </span>
                  </div>
                  <strong className="pm-stats__time">{formatListenDuration(value)}</strong>
                </div>
              );
            })}
          </FlipList>
        )}
      </TabTransition>

      <p className="pm-stats__note">
        {!socketConnected ? 'Đang kết nối lại… · ' : ''}
        Nghe ≥ {streakMin}s/ngày (giờ VN) để giữ chuỗi. Kỷ lục của bạn: {me.longestStreak} ngày.
      </p>
    </section>
  );
}
