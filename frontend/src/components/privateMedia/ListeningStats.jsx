import React, { useEffect, useMemo, useState } from 'react';
import { Check, Coins, Flame } from 'lucide-react';
import DefaultAvatar from '../DefaultAvatar';
import { AnimatedNumber, FlipList, SegmentedControl, Skeleton, TabTransition } from '../ui';
import { usePrivateMedia } from '../../context/PrivateMediaContext';
import { useAuth } from '../../context/AuthContext';
import usePrivateMediaEconomy, { formatVndCompact } from '../../hooks/usePrivateMediaEconomy';

const METRIC_OPTIONS = [
  { key: 'duration', label: 'Thời lượng' },
  { key: 'streak', label: 'Chuỗi' },
  { key: 'wealth', label: 'Tài sản' },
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
 * BẢNG XẾP HẠNG GỘP (Thời lượng · Chuỗi · Tài sản)
 *
 * Used both in the Community card on the Media page and in the Chợ Công Sở
 * modal (`defaultMetric="wealth"`), backed by one shared economy state.
 */
export default function ListeningStats({
  economy: externalEconomy = null,
  defaultMetric = 'duration',
  showStreakStrip = true,
  visible = true,
  embedded = false,
}) {
  const { user } = useAuth();
  const { session } = usePrivateMedia();
  const fallbackEconomy = usePrivateMediaEconomy({ pollActive: !externalEconomy && visible });
  const economy = externalEconomy || fallbackEconomy;

  const [metric, setMetric] = useState(defaultMetric);
  const [tickNow, setTickNow] = useState(() => Date.now());

  const {
    loading,
    fetchedAt,
    streakMe,
    streakMinSeconds,
    mergedPeople,
  } = economy;

  const isPlayingLocal = session?.status === 'PLAYING' && Boolean(session?.video);
  const anyLive = visible && (
    isPlayingLocal || mergedPeople.some((entry) => entry.isListening)
  );

  // Local 1s tick runs ONLY while this panel is actually visible and someone is playing.
  useEffect(() => {
    if (!anyLive || metric === 'streak') return undefined;
    setTickNow(Date.now());
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setTickNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [anyLive, metric]);

  const elapsedSec = anyLive
    ? Math.max(0, Math.min(59, Math.floor((tickNow - fetchedAt) / 1000)))
    : 0;

  const ranked = useMemo(() => {
    const list = mergedPeople.filter((entry) => {
      if (metric === 'wealth') return entry.netWorth > 0 || entry.totalSeconds > 0;
      if (metric === 'streak') return entry.currentStreak > 0 || entry.longestStreak > 0;
      return entry.totalSeconds > 0 || entry.todaySeconds > 0;
    });

    list.sort((a, b) => {
      if (metric === 'wealth') {
        return (b.netWorth - a.netWorth) || (b.totalSeconds - a.totalSeconds) || (a.userId - b.userId);
      }
      if (metric === 'streak') {
        return (b.currentStreak - a.currentStreak)
          || (b.longestStreak - a.longestStreak)
          || (b.totalSeconds - a.totalSeconds)
          || (a.userId - b.userId);
      }
      return (b.totalSeconds - a.totalSeconds) || (b.currentStreak - a.currentStreak) || (a.userId - b.userId);
    });

    return list.slice(0, 15).map((entry, idx) => ({ ...entry, rank: idx + 1 }));
  }, [mergedPeople, metric]);

  const metricValueOf = (entry, live) => {
    if (metric === 'wealth') return entry.netWorth || 0;
    if (metric === 'streak') return entry.currentStreak || entry.longestStreak || 0;
    return (entry.totalSeconds || 0) + (live ? elapsedSec : 0);
  };

  const maxMetric = Math.max(
    1,
    ranked.length
      ? metricValueOf(
        ranked[0],
        Boolean(ranked[0].isListening) || (Number(ranked[0].userId) === Number(user?.id) && isPlayingLocal),
      )
      : 0,
  );

  const recentDays = Array.isArray(streakMe.recentDays) ? streakMe.recentDays : [];
  const remainingToday = Math.max(0, streakMinSeconds - (streakMe.todaySeconds || 0));

  return (
    <section
      className={`pm-stats${embedded ? ' is-embedded' : ''}`}
      aria-label="Bảng xếp hạng phòng nghe"
    >
      {showStreakStrip && (
        <div
          className={`pm-streak-strip${streakMe.currentStreak > 0 ? ' is-active' : ''}${streakTierClass(streakMe.currentStreak)}`}
          aria-label="Chuỗi nghe của bạn"
          title={`Kỷ lục ${streakMe.longestStreak} ngày · Hôm nay ${formatListenDuration(streakMe.todaySeconds)} · Tổng ${formatListenDuration(streakMe.totalSeconds)}`}
        >
          <div className="pm-streak-strip__left">
            <span className="pm-streak-strip__badge">
              <Flame size={13} aria-hidden="true" />
              <strong>{streakMe.currentStreak} ngày</strong>
            </span>
            <span className={`pm-streak-strip__state${streakMe.activeToday ? ' is-done' : ''}`}>
              {streakMe.activeToday
                ? 'Đã giữ'
                : (streakMe.todaySeconds > 0 ? `Còn ${remainingToday}s` : `Kỷ lục ${streakMe.longestStreak}n`)}
            </span>
          </div>

          {recentDays.length > 0 && (
            <div className="pm-streak-dots" role="list" aria-label="7 ngày nghe gần nhất">
              {recentDays.map((day) => (
                <span
                  key={day.day}
                  role="listitem"
                  className={`pm-streak-dot${day.qualified ? ' is-hit' : ''}${day.isToday ? ' is-today' : ''}${!day.qualified && day.seconds > 0 ? ' is-partial' : ''}`}
                  title={`${day.label} (${shortDayVi(day.day)}): ${day.seconds > 0 ? formatListenDuration(day.seconds) : 'Chưa nghe'}`}
                >
                  {day.qualified ? <Check size={9} strokeWidth={3} aria-hidden="true" /> : day.label.replace('T', '')}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="pm-stats__toolbar">
        <SegmentedControl
          ariaLabel="Chỉ số xếp hạng"
          value={metric}
          onChange={setMetric}
          options={METRIC_OPTIONS}
        />
      </div>

      <TabTransition key={metric} minHeight={160}>
        {loading && !mergedPeople.length ? (
          <div className="pm-stats__skeleton" aria-busy="true">
            <Skeleton height={34} radius={8} />
            <Skeleton height={34} radius={8} />
            <Skeleton height={34} radius={8} />
          </div>
        ) : ranked.length === 0 ? (
          <p className="pm-stats__empty">
            {metric === 'streak'
              ? `Chưa có ai lập chuỗi nghe. Nghe ≥ ${streakMinSeconds}s/ngày để bắt đầu.`
              : metric === 'wealth'
                ? 'Chưa có dữ liệu tài sản. Bật phát nhạc để nhận 200đ/phút.'
                : 'Chưa có dữ liệu nghe. Bật phát nhạc để bắt đầu.'}
          </p>
        ) : (
          <FlipList className="pm-stats__list" resetKey={metric} role="list" aria-label="Danh sách xếp hạng">
            {ranked.map((entry) => {
              const mine = Number(entry.userId) === Number(user?.id);
              const live = Boolean(entry.isListening) || (mine && isPlayingLocal);
              const value = metricValueOf(entry, live);
              const ratio = Math.min(1, Math.max(0.05, value / maxMetric));
              const liveToday = (entry.todaySeconds || 0) + (live ? elapsedSec : 0);
              const liveTotal = (entry.totalSeconds || 0) + (live ? elapsedSec : 0);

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
                      {metric !== 'streak' && entry.currentStreak > 0 && (
                        <span
                          className={`pm-stats__streak${streakTierClass(entry.currentStreak)}`}
                          title={`Chuỗi ${entry.currentStreak} ngày liên tiếp`}
                        >
                          <Flame size={10} aria-hidden="true" />
                          {entry.currentStreak}
                        </span>
                      )}
                      {metric === 'streak' && entry.longestStreak > entry.currentStreak && (
                        <span className="pm-stats__record" title={`Kỷ lục ${entry.longestStreak} ngày`}>
                          kỷ lục {entry.longestStreak}
                        </span>
                      )}
                      {metric === 'wealth' && liveTotal > 0 && (
                        <span className="pm-stats__record">
                          {formatListenDuration(liveTotal)}
                        </span>
                      )}
                      {metric === 'duration' && liveToday > 0 && (
                        <span className="pm-stats__record">
                          hôm nay {formatListenDuration(liveToday)}
                        </span>
                      )}
                    </div>
                    <span className="pm-stats__bar" aria-hidden="true">
                      <i style={{ transform: `scaleX(${ratio})` }} />
                    </span>
                  </div>

                  <strong className="pm-stats__time">
                    {metric === 'streak' ? (
                      `${entry.currentStreak} ngày`
                    ) : metric === 'wealth' ? (
                      <span className="pm-stats__wealth">
                        <Coins size={12} aria-hidden="true" />
                        <AnimatedNumber value={entry.netWorth} duration={450} formatFn={formatVndCompact} />
                      </span>
                    ) : (
                      formatListenDuration(value)
                    )}
                  </strong>
                </div>
              );
            })}
          </FlipList>
        )}
      </TabTransition>
    </section>
  );
}
