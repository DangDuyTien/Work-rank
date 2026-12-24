import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight, ArrowUpRight, ChevronRight, Coins, Flame, Loader2,
  Newspaper, Package, Store, TrendingUp, Trophy,
} from 'lucide-react';
import DefaultAvatar from '../DefaultAvatar';
import {
  AnimatedModal, FlipList, SegmentedControl, Skeleton, TabTransition,
} from '../ui';
import { usePrivateMedia } from '../../context/PrivateMediaContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/UiContext';
import { messageFrom, privateMediaApi } from '../../services/privateMediaApi';

const MARKET_TABS = [
  { key: 'floor', label: 'Sàn giao dịch' },
  { key: 'bag', label: 'Kho hàng' },
  { key: 'rich', label: 'Top Đại Gia' },
];

export function formatVnd(amount) {
  const value = Math.round(Number(amount) || 0);
  return `${value.toLocaleString('vi-VN')}đ`;
}

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function Sparkline({ points = [], up = true }) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const w = 64;
  const h = 22;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1, max - min);
  const coords = points.map((val, idx) => {
    const x = (idx / (points.length - 1)) * (w - 4) + 2;
    const y = h - 3 - ((val - min) / span) * (h - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg className={`pm-spark${up ? ' is-up' : ' is-down'}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" points={coords} />
    </svg>
  );
}

/**
 * CHỢ CÔNG SỞ — Office Goods Trading Mini-Game
 *
 * Keeps the main Private Media page ultra-clean: only a compact 2-line wallet
 * & headline card lives in the rail. Clicking opens a portal-mounted
 * `<AnimatedModal>` with the live 15-minute trading floor, portfolio and
 * Top Đại Gia wealth leaderboard.
 */
export default function OfficeMarket() {
  const { user } = useAuth();
  const { socket, roomMode, entitled } = usePrivateMedia();
  const toast = useToast();

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('floor');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState(null);
  const [earnedBadge, setEarnedBadge] = useState(null);
  const [tickNow, setTickNow] = useState(() => Date.now());
  const hasDataRef = useRef(false);
  const earnedTimerRef = useRef(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!entitled) return;
    if (!silent && !hasDataRef.current) setLoading(true);
    try {
      const result = await privateMediaApi.getMarket({ limit: 15 });
      hasDataRef.current = true;
      setData(result);
    } catch {
      // Keep last valid snapshot.
    } finally {
      setLoading(false);
    }
  }, [entitled]);

  useEffect(() => {
    load({ silent: hasDataRef.current });
  }, [load, roomMode]);

  useEffect(() => {
    if (!socket) return undefined;
    const onMarketUpdated = () => load({ silent: true });
    const onWalletEarned = (payload) => {
      if (payload?.earned > 0) {
        setEarnedBadge(`+${formatVnd(payload.earned)}`);
        clearTimeout(earnedTimerRef.current);
        earnedTimerRef.current = setTimeout(() => setEarnedBadge(null), 3500);
      }
      load({ silent: true });
    };
    socket.on('private-media:market-updated', onMarketUpdated);
    socket.on('private-media:wallet-earned', onWalletEarned);
    return () => {
      socket.off('private-media:market-updated', onMarketUpdated);
      socket.off('private-media:wallet-earned', onWalletEarned);
      clearTimeout(earnedTimerRef.current);
    };
  }, [socket, load]);

  // Auto-refresh right when the 15-minute market tick flips.
  const nextTickAt = data?.market?.nextTickAt || 0;
  useEffect(() => {
    if (!entitled || !nextTickAt) return undefined;
    const delay = Math.max(1200, nextTickAt - Date.now() + 800);
    const timer = setTimeout(() => load({ silent: true }), Math.min(delay, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [entitled, nextTickAt, load]);

  // 1s countdown clock ONLY while the modal is open.
  useEffect(() => {
    if (!open) return undefined;
    setTickNow(Date.now());
    const timer = setInterval(() => setTickNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  const holdingMap = useMemo(() => {
    const map = new Map();
    for (const item of data?.holdings || []) map.set(item.itemKey, item);
    return map;
  }, [data?.holdings]);

  const handleTrade = useCallback(async (itemKey, side, quantity) => {
    if (!quantity || quantity < 1 || busyKey) return;
    const key = `${side}:${itemKey}`;
    setBusyKey(key);
    try {
      const result = await privateMediaApi.tradeMarket({ itemKey, side, quantity });
      if (result?.state) setData(result.state);
      const t = result?.trade;
      if (t) {
        if (t.side === 'buy') {
          toast.success(`Đã mua ${t.quantity} ${t.itemName} (${formatVnd(t.totalAmount)}).`);
        } else {
          const pnlText = t.realizedPnl === 0
            ? 'hòa vốn'
            : t.realizedPnl > 0
              ? `lãi +${formatVnd(t.realizedPnl)}`
              : `lỗ ${formatVnd(t.realizedPnl)}`;
          toast.success(`Đã bán ${t.quantity} ${t.itemName} thu ${formatVnd(t.totalAmount)} (${pnlText}).`);
        }
      }
    } catch (err) {
      toast.warning(messageFrom(err, 'Không thực hiện được giao dịch.'));
    } finally {
      setBusyKey(null);
    }
  }, [busyKey, toast]);

  const wallet = data?.wallet || {
    balance: 0,
    holdingsValue: 0,
    netWorth: 0,
    ratePerMinute: 200,
    streakMultiplier: 1,
    secondsToNextReward: 60,
    rank: null,
  };
  const market = data?.market || null;
  const headline = market?.headline || null;
  const items = market?.items || [];
  const holdings = data?.holdings || [];
  const leaderboard = data?.leaderboard || [];
  const countdown = nextTickAt ? formatCountdown(nextTickAt - tickNow) : '--:--';

  return (
    <>
      <button
        type="button"
        className="pm-market-trigger"
        onClick={() => { setOpen(true); load({ silent: hasDataRef.current }); }}
        aria-label="Mở Chợ Công Sở"
      >
        <div className="pm-market-trigger__top">
          <span className="pm-market-trigger__title">
            <Store size={15} aria-hidden="true" />
            Chợ Công Sở
          </span>
          <span className="pm-market-trigger__wallet">
            {earnedBadge && <em className="pm-market-trigger__earned">{earnedBadge}</em>}
            <strong>{formatVnd(wallet.balance)}</strong>
            <ChevronRight size={14} aria-hidden="true" />
          </span>
        </div>
        <div className="pm-market-trigger__sub">
          <span className={`pm-market-trigger__news${headline?.direction === 'up' ? ' is-up' : ' is-down'}`}>
            {headline
              ? `${headline.itemName} ${headline.changePct >= 0 ? '+' : ''}${headline.changePct}%`
              : 'Đang tải giá chợ…'}
          </span>
          <span className="pm-market-trigger__rate">
            +{formatVnd(wallet.ratePerMinute)}/phút
          </span>
        </div>
      </button>

      <AnimatedModal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Chợ Công Sở"
        maxWidth={680}
      >
        <div className="pm-market">
          <div className="pm-market__summary">
            <div className="pm-market__metric">
              <span>Tiền mặt</span>
              <strong>{formatVnd(wallet.balance)}</strong>
            </div>
            <div className="pm-market__metric">
              <span>Hàng đang giữ</span>
              <strong>{formatVnd(wallet.holdingsValue)}</strong>
            </div>
            <div className="pm-market__metric is-accent">
              <span>Tổng tài sản</span>
              <strong>{formatVnd(wallet.netWorth)}</strong>
            </div>
            <div className="pm-market__metric">
              <span>Kiếm khi nghe</span>
              <strong>
                +{formatVnd(wallet.ratePerMinute)}/p
                {wallet.streakMultiplier > 1 && <em> ×{wallet.streakMultiplier}</em>}
              </strong>
            </div>
          </div>

          {headline && (
            <div className={`pm-market__news${headline.direction === 'up' ? ' is-up' : ' is-down'}`}>
              <Newspaper size={15} aria-hidden="true" />
              <div className="pm-market__news-body">
                <strong>Tin vỉa hè</strong>
                <p>{headline.text}</p>
              </div>
              <span className="pm-market__countdown" title="Giá đổi đồng loạt mỗi 15 phút cho cả phòng">
                Đổi giá {countdown}
              </span>
            </div>
          )}

          <div className="pm-market__tabs">
            <SegmentedControl
              ariaLabel="Khu vực Chợ Công Sở"
              value={tab}
              onChange={setTab}
              options={[
                MARKET_TABS[0],
                { key: 'bag', label: holdings.length ? `Kho hàng (${holdings.length})` : 'Kho hàng' },
                MARKET_TABS[2],
              ]}
            />
            <span className="pm-market__hint">
              {roomMode === 'shared'
                ? 'Đang ở Nghe chung (+25% thưởng)'
                : 'Vào Nghe chung để +25% tiền nghe'}
            </span>
          </div>

          <TabTransition key={tab} minHeight={300}>
            {loading && !data ? (
              <div className="pm-market__skeleton" aria-busy="true">
                <Skeleton height={58} radius={9} />
                <Skeleton height={58} radius={9} />
                <Skeleton height={58} radius={9} />
              </div>
            ) : tab === 'floor' ? (
              <div className="pm-market__list" role="list" aria-label="Bảng giá hàng công sở">
                {items.map((item) => {
                  const held = holdingMap.get(item.key);
                  const qtyHeld = held?.quantity || 0;
                  const up = item.changePct >= 0;
                  const maxAffordable = item.price > 0 ? Math.floor(wallet.balance / item.price) : 0;
                  const buyBusy = busyKey === `buy:${item.key}`;
                  const sellBusy = busyKey === `sell:${item.key}`;

                  return (
                    <div key={item.key} role="listitem" className={`pm-market-item${item.featured ? ' is-featured' : ''}`}>
                      <div className="pm-market-item__info">
                        <div className="pm-market-item__name">
                          <strong>{item.name}</strong>
                          {item.featured && <em className="pm-market-item__hot">Tin nóng</em>}
                          {qtyHeld > 0 && <em className="pm-market-item__held">Giữ {qtyHeld}</em>}
                        </div>
                        <span className="pm-market-item__tag">
                          {item.tag}
                          {held?.avgCost > 0 ? ` · Vốn TB ${formatVnd(held.avgCost)}` : ''}
                        </span>
                      </div>

                      <Sparkline points={item.history} up={up} />

                      <div className="pm-market-item__price">
                        <strong>{formatVnd(item.price)}</strong>
                        <span className={up ? 'is-up' : 'is-down'}>
                          {up ? <ArrowUpRight size={12} aria-hidden="true" /> : <ArrowDownRight size={12} aria-hidden="true" />}
                          {up ? '+' : ''}{item.changePct}%
                        </span>
                      </div>

                      <div className="pm-market-item__actions">
                        <button
                          type="button"
                          className="pm-mkt-btn is-buy"
                          disabled={maxAffordable < 1 || Boolean(busyKey)}
                          onClick={() => handleTrade(item.key, 'buy', 1)}
                          title={`Mua 1 (${formatVnd(item.price)})`}
                        >
                          {buyBusy ? <Loader2 size={12} className="pm-spin" aria-hidden="true" /> : 'Mua 1'}
                        </button>
                        {maxAffordable >= 5 ? (
                          <button
                            type="button"
                            className="pm-mkt-btn"
                            disabled={Boolean(busyKey)}
                            onClick={() => handleTrade(item.key, 'buy', 5)}
                            title={`Mua 5 (${formatVnd(item.price * 5)})`}
                          >
                            ×5
                          </button>
                        ) : maxAffordable >= 2 ? (
                          <button
                            type="button"
                            className="pm-mkt-btn"
                            disabled={Boolean(busyKey)}
                            onClick={() => handleTrade(item.key, 'buy', maxAffordable)}
                            title={`Mua tối đa ${maxAffordable} (${formatVnd(item.price * maxAffordable)})`}
                          >
                            Max ({maxAffordable})
                          </button>
                        ) : null}
                        {qtyHeld > 0 && (
                          <>
                            <button
                              type="button"
                              className="pm-mkt-btn is-sell"
                              disabled={Boolean(busyKey)}
                              onClick={() => handleTrade(item.key, 'sell', 1)}
                              title={`Bán 1 thu ${formatVnd(item.price)}`}
                            >
                              {sellBusy ? <Loader2 size={12} className="pm-spin" aria-hidden="true" /> : 'Bán 1'}
                            </button>
                            {qtyHeld > 1 && (
                              <button
                                type="button"
                                className="pm-mkt-btn is-sell"
                                disabled={Boolean(busyKey)}
                                onClick={() => handleTrade(item.key, 'sell', qtyHeld)}
                                title={`Bán hết ${qtyHeld} thu ${formatVnd(item.price * qtyHeld)}`}
                              >
                                Hết
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : tab === 'bag' ? (
              holdings.length === 0 ? (
                <div className="pm-market__empty">
                  <Package size={24} aria-hidden="true" />
                  <p>Kho hàng đang trống.</p>
                  <span>Nghe nhạc 1 phút để nhận {formatVnd(wallet.ratePerMinute)}, sau đó quay lại Sàn giao dịch để gom hàng giá rẻ nhé!</span>
                </div>
              ) : (
                <div className="pm-market__list" role="list" aria-label="Kho hàng của bạn">
                  {holdings.map((item) => {
                    const gain = item.pnl >= 0;
                    return (
                      <div key={item.itemKey} role="listitem" className="pm-market-item pm-market-item--bag">
                        <div className="pm-market-item__info">
                          <div className="pm-market-item__name">
                            <strong>{item.name}</strong>
                            <em className="pm-market-item__held">×{item.quantity}</em>
                          </div>
                          <span className="pm-market-item__tag">
                            Vốn TB {formatVnd(item.avgCost)} · Giá hiện tại {formatVnd(item.currentPrice)}
                          </span>
                        </div>
                        <div className="pm-market-item__price">
                          <strong>{formatVnd(item.marketValue)}</strong>
                          <span className={gain ? 'is-up' : 'is-down'}>
                            {gain ? '+' : ''}{formatVnd(item.pnl)} ({gain ? '+' : ''}{item.pnlPct}%)
                          </span>
                        </div>
                        <div className="pm-market-item__actions">
                          <button
                            type="button"
                            className="pm-mkt-btn is-sell"
                            disabled={Boolean(busyKey)}
                            onClick={() => handleTrade(item.itemKey, 'sell', 1)}
                          >
                            Bán 1
                          </button>
                          {item.quantity > 1 && (
                            <button
                              type="button"
                              className="pm-mkt-btn is-sell"
                              disabled={Boolean(busyKey)}
                              onClick={() => handleTrade(item.itemKey, 'sell', item.quantity)}
                            >
                              Bán hết
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : leaderboard.length === 0 ? (
              <div className="pm-market__empty">
                <Trophy size={24} aria-hidden="true" />
                <p>Chưa có ai lên bảng Top Đại Gia.</p>
                <span>Bật nhạc nghe để trở thành người đầu tiên kiếm 200đ/phút!</span>
              </div>
            ) : (
              <FlipList className="pm-market__leaders" resetKey={tab} role="list" aria-label="Bảng xếp hạng Top Đại Gia">
                {leaderboard.map((entry) => {
                  const mine = Number(entry.userId) === Number(user?.id);
                  return (
                    <div key={entry.userId} role="listitem" className={`pm-market-leader${mine ? ' is-mine' : ''}${entry.rank === 1 ? ' is-top' : ''}`}>
                      <span className="pm-stats__rank">{entry.rank}</span>
                      <DefaultAvatar
                        src={entry.avatarUrl}
                        name={entry.name}
                        userId={entry.userId}
                        size={28}
                        shape="circle"
                        alt={entry.name}
                      />
                      <div className="pm-market-leader__who">
                        <div className="pm-stats__line">
                          <span className="pm-stats__name">{mine ? 'Bạn' : entry.name}</span>
                          {entry.currentStreak > 0 && (
                            <span className="pm-stats__streak" title={`Chuỗi ${entry.currentStreak} ngày`}>
                              <Flame size={10} aria-hidden="true" /> {entry.currentStreak}
                            </span>
                          )}
                        </div>
                        <span className="pm-market-leader__sub">
                          Tiền mặt {formatVnd(entry.balance)} · Hàng {formatVnd(entry.holdingsValue)}
                        </span>
                      </div>
                      <strong className="pm-market-leader__worth">
                        <Coins size={13} aria-hidden="true" />
                        {formatVnd(entry.netWorth)}
                      </strong>
                    </div>
                  );
                })}
              </FlipList>
            )}
          </TabTransition>

          <p className="pm-market__footer">
            <TrendingUp size={13} aria-hidden="true" />
            Nghe nhạc thật nhận 200đ/phút · Chuỗi 3 ngày ×1.2 · 7 ngày ×1.5 · 14 ngày ×2 · Nghe chung +25%.
          </p>
        </div>
      </AnimatedModal>
    </>
  );
}
