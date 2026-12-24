import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePrivateMedia } from '../context/PrivateMediaContext';
import { useToast } from '../context/UiContext';
import { messageFrom, privateMediaApi } from '../services/privateMediaApi';

const MASK_KEY = 'workrank:pm-bank:mask-balance';

export function formatVnd(amount) {
  const value = Math.round(Number(amount) || 0);
  return `${value.toLocaleString('vi-VN')} ₫`;
}

export function formatVndCompact(amount) {
  const value = Math.round(Number(amount) || 0);
  return `${value.toLocaleString('vi-VN')}đ`;
}

/**
 * Shared controller for wallet, Chợ Công Sở market, and unified rankings.
 *
 * Replaces the separate polling loops that used to run independently in
 * `OfficeMarket` and `ListeningStats`, and avoids any page-level 1s ticker.
 */
export default function usePrivateMediaEconomy({ pollActive = false } = {}) {
  const { socket, session, roomMode, entitled } = usePrivateMedia();
  const toast = useToast();

  const [marketData, setMarketData] = useState(null);
  const [statsData, setStatsData] = useState(null);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [earnedBadge, setEarnedBadge] = useState(null);
  const [maskBalance, setMaskBalance] = useState(() => {
    try { return localStorage.getItem(MASK_KEY) === '1'; } catch { return false; }
  });

  const hasDataRef = useRef(false);
  const earnedTimerRef = useRef(null);

  const toggleMask = useCallback(() => {
    setMaskBalance((prev) => {
      const next = !prev;
      try { localStorage.setItem(MASK_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const refresh = useCallback(async ({ silent = false, includeStats = true } = {}) => {
    if (!entitled) return;
    if (!silent && !hasDataRef.current) setLoading(true);
    try {
      const tasks = [
        privateMediaApi.getMarket({ limit: 20 }),
        includeStats ? privateMediaApi.getListenStats({ scope: 'all', limit: 20 }) : Promise.resolve(null),
      ];
      const [mkt, st] = await Promise.all(tasks);
      hasDataRef.current = true;
      if (mkt) setMarketData(mkt);
      if (st) setStatsData(st);
      setFetchedAt(Date.now());
    } catch {
      // Keep last valid snapshot rather than flashing an error state.
    } finally {
      setLoading(false);
    }
  }, [entitled]);

  useEffect(() => {
    refresh({ silent: hasDataRef.current, includeStats: true });
  }, [refresh, roomMode]);

  useEffect(() => {
    if (!socket) return undefined;
    const onMarketUpdated = () => refresh({ silent: true, includeStats: false });
    const onStatsUpdated = () => refresh({ silent: true, includeStats: true });
    const onWalletEarned = (payload) => {
      if (payload?.earned > 0) {
        const text = `+${formatVndCompact(payload.earned)}`;
        setEarnedBadge(text);
        toast.info(`Sinh lời nghe nhạc: ${text}`, { duration: 4000 });
        clearTimeout(earnedTimerRef.current);
        earnedTimerRef.current = setTimeout(() => setEarnedBadge(null), 4000);
      }
      refresh({ silent: true, includeStats: true });
    };
    socket.on('private-media:market-updated', onMarketUpdated);
    socket.on('private-media:listen-stats-updated', onStatsUpdated);
    socket.on('private-media:wallet-earned', onWalletEarned);
    return () => {
      socket.off('private-media:market-updated', onMarketUpdated);
      socket.off('private-media:listen-stats-updated', onStatsUpdated);
      socket.off('private-media:wallet-earned', onWalletEarned);
      clearTimeout(earnedTimerRef.current);
    };
  }, [socket, refresh, toast]);

  // Refresh right when the 2-minute market price bucket flips.
  const nextTickAt = marketData?.market?.nextTickAt || 0;
  useEffect(() => {
    if (!entitled || !nextTickAt) return undefined;
    const delay = Math.max(1200, nextTickAt - Date.now() + 600);
    const timer = setTimeout(() => refresh({ silent: true, includeStats: false }), Math.min(delay, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [entitled, nextTickAt, refresh]);

  // Single 25s background sync only while leaderboard or market modal is visible.
  useEffect(() => {
    if (!entitled || !pollActive) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refresh({ silent: true, includeStats: true });
      }
    }, 25_000);
    return () => clearInterval(timer);
  }, [entitled, pollActive, refresh]);

  const executeTrade = useCallback(async ({ itemKey, side, quantity }) => {
    try {
      const result = await privateMediaApi.tradeMarket({ itemKey, side, quantity });
      if (result?.state) {
        setMarketData(result.state);
        setFetchedAt(Date.now());
      }
      const t = result?.trade;
      if (t) {
        if (t.side === 'buy') {
          toast.success(`Đã mua ${t.quantity} ${t.itemName} (${formatVnd(t.totalAmount)}).`, { duration: 4000 });
        } else {
          const pnlText = t.realizedPnl === 0
            ? 'hòa vốn'
            : t.realizedPnl > 0
              ? `lãi +${formatVnd(t.realizedPnl)}`
              : `lỗ ${formatVnd(t.realizedPnl)}`;
          toast.success(`Đã bán ${t.quantity} ${t.itemName} thu ${formatVnd(t.totalAmount)} (${pnlText}).`, { duration: 4000 });
        }
      }
      return { ok: true, trade: t };
    } catch (err) {
      toast.warning(messageFrom(err, 'Không thực hiện được giao dịch.'));
      return { ok: false };
    }
  }, [toast]);

  // Merge market leaderboard (has netWorth/holdingsValue) + stats leaderboard (has longestStreak).
  const mergedPeople = useMemo(() => {
    const byId = new Map();
    for (const row of statsData?.leaderboard || []) {
      const id = Number(row.userId);
      byId.set(id, {
        userId: id,
        name: row.name,
        avatarUrl: row.avatarUrl || null,
        todaySeconds: Number(row.todaySeconds) || 0,
        totalSeconds: Number(row.totalSeconds) || 0,
        currentStreak: Number(row.currentStreak) || 0,
        longestStreak: Number(row.longestStreak) || Number(row.currentStreak) || 0,
        isListening: Boolean(row.isListening),
        balance: Number(row.balance) || 0,
        holdingsValue: 0,
        netWorth: Number(row.balance) || 0,
      });
    }
    for (const row of marketData?.leaderboard || []) {
      const id = Number(row.userId);
      const prev = byId.get(id);
      byId.set(id, {
        userId: id,
        name: row.name || prev?.name || `Thành viên #${id}`,
        avatarUrl: row.avatarUrl || prev?.avatarUrl || null,
        todaySeconds: Math.max(Number(row.todaySeconds) || 0, prev?.todaySeconds || 0),
        totalSeconds: Math.max(Number(row.totalSeconds) || 0, prev?.totalSeconds || 0),
        currentStreak: Number(row.currentStreak ?? prev?.currentStreak) || 0,
        longestStreak: Math.max(Number(prev?.longestStreak) || 0, Number(row.currentStreak) || 0),
        isListening: Boolean(row.isListening || prev?.isListening),
        balance: Number(row.balance ?? prev?.balance) || 0,
        holdingsValue: Number(row.holdingsValue) || 0,
        netWorth: Number(row.netWorth ?? row.balance ?? prev?.netWorth) || 0,
      });
    }
    return [...byId.values()];
  }, [marketData?.leaderboard, statsData?.leaderboard]);

  const wallet = marketData?.wallet || {
    balance: 0,
    holdingsValue: 0,
    netWorth: 0,
    ratePerMinute: 200,
    streakMultiplier: 1,
    remainderSeconds: 0,
    secondsToNextReward: 60,
    todaySeconds: 0,
    totalSeconds: 0,
    isListening: false,
    rank: null,
    rivalAbove: null,
    activeListenersCount: 0,
  };

  const isPlayingLocal = session?.status === 'PLAYING' && Boolean(session?.video);
  const activelyEarning = isPlayingLocal || Boolean(wallet.isListening);

  const streakMe = statsData?.me || {
    todaySeconds: wallet.todaySeconds || 0,
    totalSeconds: wallet.totalSeconds || 0,
    currentStreak: wallet.currentStreak || 0,
    longestStreak: wallet.currentStreak || 0,
    activeToday: (wallet.todaySeconds || 0) >= 30,
    recentDays: [],
  };

  return {
    loading,
    fetchedAt,
    refresh,
    executeTrade,
    wallet,
    market: marketData?.market || null,
    holdings: marketData?.holdings || [],
    streakMe,
    streakMinSeconds: statsData?.streakMinSeconds || 30,
    mergedPeople,
    activelyEarning,
    earnedBadge,
    maskBalance,
    toggleMask,
  };
}
