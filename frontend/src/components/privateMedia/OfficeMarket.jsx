import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight, ArrowUpRight, Candy, Check, ChevronRight, Clock, Coffee,
  Coins, Copy, CupSoda, Disc3, Eye, EyeOff, Flame, Loader2, Minus, Newspaper,
  Package, Plus, ShieldCheck, Soup, Store, TrendingUp, Trophy,
} from 'lucide-react';
import DefaultAvatar from '../DefaultAvatar';
import {
  AnimatedModal, AnimatedNumber, FlipList, SegmentedControl, Skeleton, TabTransition,
} from '../ui';
import { usePrivateMedia } from '../../context/PrivateMediaContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/UiContext';
import { messageFrom, privateMediaApi } from '../../services/privateMediaApi';
import { formatListenDuration } from './ListeningStats';

const SIDE_OPTIONS = [
  { key: 'buy', label: 'Mua vào' },
  { key: 'sell', label: 'Bán ra' },
];

const ITEM_ICONS = {
  candy: Candy,
  noodle: Soup,
  coffee: Coffee,
  milktea: CupSoda,
  cassette: Disc3,
};

const MASK_KEY = 'workrank:pm-bank:mask-balance';

export function formatVnd(amount) {
  const value = Math.round(Number(amount) || 0);
  return `${value.toLocaleString('vi-VN')} ₫`;
}

function formatVndCompact(amount) {
  const value = Math.round(Number(amount) || 0);
  return `${value.toLocaleString('vi-VN')}đ`;
}

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Crisp double-diamond emblem inspired by modern Vietnamese crimson-black banking. */
function BankDiamondMark({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 20" fill="none" aria-hidden="true" className="pm-tcb-mark">
      <path d="M10 1.5L18.5 10L10 18.5L1.5 10L10 1.5Z" stroke="#E60012" strokeWidth="2.8" strokeLinejoin="miter" />
      <path d="M18 1.5L26.5 10L18 18.5L9.5 10L18 1.5Z" stroke="#E60012" strokeWidth="2.8" strokeLinejoin="miter" />
    </svg>
  );
}

/** Spacious area sparkline with end-point marker so trends read at a glance. */
function Sparkline({ points = [], up = true, id = 'spark' }) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const w = 136;
  const h = 38;
  const padX = 4;
  const padY = 5;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1, max - min);

  const coords = points.map((val, idx) => {
    const x = padX + (idx / (points.length - 1)) * (w - padX * 2);
    const y = h - padY - ((val - min) / span) * (h - padY * 2);
    return [x, y];
  });
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const area = `${first[0].toFixed(1)},${h - 1} ${line} ${last[0].toFixed(1)},${h - 1}`;
  const gradId = `pm-spark-grad-${id}`;

  return (
    <svg className={`pm-spark${up ? ' is-up' : ' is-down'}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <polygon fill={`url(#${gradId})`} points={area} />
      <polyline fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={line} />
      <circle cx={last[0]} cy={last[1]} r="3" fill="currentColor" />
    </svg>
  );
}

/**
 * CHỢ CÔNG SỞ — Techcombank-Style Private Banking & Live Trading Desk
 *
 * Crisp obsidian / pure-white / crimson (#E60012) aesthetic featuring:
 *   - Priority account card with balance visibility toggle (eye icon),
 *     account number copy, and live "Sinh lời tự động" per-second accrual
 *   - Authentic SMS-style balance change notification strip
 *   - 2-minute live trading floor + Buy/Sell Order Ticket + Đua Top Đại Gia
 */
export default function OfficeMarket() {
  const { user } = useAuth();
  const { socket, session, roomMode, entitled } = usePrivateMedia();
  const toast = useToast();

  const [open, setOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState('candy');
  const [tradeSide, setTradeSide] = useState('buy');
  const [qty, setQty] = useState(1);
  const [sideTab, setSideTab] = useState('rich');
  const [data, setData] = useState(null);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [earnedBadge, setEarnedBadge] = useState(null);
  const [bankNotice, setBankNotice] = useState(null);
  const [copiedAcct, setCopiedAcct] = useState(false);
  const [maskBalance, setMaskBalance] = useState(() => {
    try { return localStorage.getItem(MASK_KEY) === '1'; } catch { return false; }
  });
  const [tickNow, setTickNow] = useState(() => Date.now());
  const hasDataRef = useRef(false);
  const earnedTimerRef = useRef(null);

  const isPlayingLocal = session?.status === 'PLAYING' && Boolean(session?.video);
  const uidPad = String(user?.id || 1).padStart(4, '0');
  const accountFull = `1903 8868 ${uidPad}`;
  const accountShort = `1903••••${uidPad}`;

  const toggleMask = () => {
    setMaskBalance((prev) => {
      const next = !prev;
      try { localStorage.setItem(MASK_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  };

  const copyAccount = async () => {
    try {
      await navigator.clipboard.writeText(accountFull.replace(/\s+/g, ''));
      setCopiedAcct(true);
      setTimeout(() => setCopiedAcct(false), 1800);
    } catch { /* ignore */ }
  };

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!entitled) return;
    if (!silent && !hasDataRef.current) setLoading(true);
    try {
      const result = await privateMediaApi.getMarket({ limit: 15 });
      hasDataRef.current = true;
      setData(result);
      setFetchedAt(Date.now());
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
        const text = `+${formatVnd(payload.earned)}`;
        setEarnedBadge(text);
        const sd = payload.balance != null ? ` | SD: ${formatVnd(payload.balance)}` : '';
        setBankNotice(`TK ${accountShort} | +${Math.round(payload.earned).toLocaleString('vi-VN')} VND | Sinh lời nghe nhạc${sd}`);
        clearTimeout(earnedTimerRef.current);
        earnedTimerRef.current = setTimeout(() => setEarnedBadge(null), 4500);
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
  }, [socket, load, accountShort]);

  // Auto-refresh right when the 2-minute market tick flips.
  const nextTickAt = data?.market?.nextTickAt || 0;
  useEffect(() => {
    if (!entitled || !nextTickAt) return undefined;
    const delay = Math.max(1200, nextTickAt - Date.now() + 600);
    const timer = setTimeout(() => load({ silent: true }), Math.min(delay, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [entitled, nextTickAt, load]);

  // Live 1s ticker while playing OR while modal is open so money/durations tick smoothly.
  useEffect(() => {
    if (!open && !isPlayingLocal) return undefined;
    setTickNow(Date.now());
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setTickNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [open, isPlayingLocal]);

  // Background refresh every 15s while modal is open to keep live race exact.
  useEffect(() => {
    if (!open || !entitled) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load({ silent: true });
    }, 15_000);
    return () => clearInterval(timer);
  }, [open, entitled, load]);

  const holdingMap = useMemo(() => {
    const map = new Map();
    for (const item of data?.holdings || []) map.set(item.itemKey, item);
    return map;
  }, [data?.holdings]);

  const wallet = data?.wallet || {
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
  const market = data?.market || null;
  const headline = market?.headline || null;
  const items = market?.items || [];
  const holdings = data?.holdings || [];
  const leaderboard = data?.leaderboard || [];
  const countdown = nextTickAt ? formatCountdown(nextTickAt - tickNow) : '--:--';

  // Smooth per-second live projection since the last authoritative snapshot.
  const elapsedSec = Math.max(0, Math.min(59, Math.floor((tickNow - fetchedAt) / 1000)));
  const activelyEarning = isPlayingLocal || Boolean(wallet.isListening);
  const liveCycleSec = activelyEarning
    ? Math.min(59, (wallet.remainderSeconds || 0) + elapsedSec)
    : (wallet.remainderSeconds || 0);
  const liveAccruedVnd = Math.floor((liveCycleSec / 60) * (wallet.ratePerMinute || 200));
  const liveSecondsLeft = Math.max(1, 60 - liveCycleSec);
  const liveAccrueRatio = Math.min(1, liveCycleSec / 60);
  const liveTodaySec = (wallet.todaySeconds || 0) + (activelyEarning ? elapsedSec : 0);

  const selectedItem = items.find((item) => item.key === selectedKey) || items[0] || null;
  const selectedHolding = selectedItem ? holdingMap.get(selectedItem.key) : null;
  const heldQty = selectedHolding?.quantity || 0;
  const maxBuy = selectedItem?.price > 0 ? Math.floor(wallet.balance / selectedItem.price) : 0;
  const maxForSide = tradeSide === 'buy' ? maxBuy : heldQty;

  const safeQty = Math.max(1, Math.min(10_000, Math.floor(Number(qty) || 1)));
  const orderTotal = selectedItem ? selectedItem.price * safeQty : 0;
  const estimatedPnl = tradeSide === 'sell' && selectedHolding && selectedItem
    ? Math.round((selectedItem.price - selectedHolding.avgCost) * safeQty)
    : null;
  const canSubmit = Boolean(
    selectedItem
    && !submitting
    && (tradeSide === 'buy' ? (maxBuy >= 1 && safeQty <= maxBuy) : (heldQty >= 1 && safeQty <= heldQty)),
  );

  const selectItem = (itemKey, preferredSide = null) => {
    setSelectedKey(itemKey);
    if (preferredSide) setTradeSide(preferredSide);
    setQty(1);
  };

  const applyPreset = (value) => {
    if (value === 'half') {
      setQty(Math.max(1, Math.floor(maxForSide / 2)));
    } else if (value === 'all') {
      setQty(Math.max(1, maxForSide));
    } else {
      setQty(value);
    }
  };

  const submitOrder = useCallback(async (event) => {
    event?.preventDefault?.();
    if (!selectedItem || !canSubmit) return;
    setSubmitting(true);
    try {
      const result = await privateMediaApi.tradeMarket({
        itemKey: selectedItem.key,
        side: tradeSide,
        quantity: safeQty,
      });
      if (result?.state) {
        setData(result.state);
        setFetchedAt(Date.now());
      }
      const t = result?.trade;
      if (t) {
        const sd = ` | SD: ${formatVnd(t.balance)}`;
        if (t.side === 'buy') {
          setBankNotice(`TK ${accountShort} | -${Math.round(t.totalAmount).toLocaleString('vi-VN')} VND | Mua ${t.quantity} ${t.itemName}${sd}`);
          toast.success(`Đã mua ${t.quantity} ${t.itemName} (${formatVnd(t.totalAmount)}).`);
        } else {
          const pnlText = t.realizedPnl === 0
            ? 'hòa vốn'
            : t.realizedPnl > 0
              ? `lãi +${formatVnd(t.realizedPnl)}`
              : `lỗ ${formatVnd(t.realizedPnl)}`;
          setBankNotice(`TK ${accountShort} | +${Math.round(t.totalAmount).toLocaleString('vi-VN')} VND | Bán ${t.quantity} ${t.itemName} (${pnlText})${sd}`);
          toast.success(`Đã bán ${t.quantity} ${t.itemName} thu ${formatVnd(t.totalAmount)} (${pnlText}).`);
        }
      }
      setQty(1);
    } catch (err) {
      toast.warning(messageFrom(err, 'Không thực hiện được giao dịch.'));
    } finally {
      setSubmitting(false);
    }
  }, [accountShort, canSubmit, safeQty, selectedItem, toast, tradeSide]);

  const SelectedIcon = (selectedItem && ITEM_ICONS[selectedItem.key]) || Store;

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
            <BankDiamondMark size={18} />
            Chợ Công Sở
            {activelyEarning && <i className="pm-live-dot" title="Đang nghe và sinh lời trực tiếp" aria-hidden="true" />}
          </span>
          <span className="pm-market-trigger__wallet">
            {earnedBadge && <em className="pm-market-trigger__earned">{earnedBadge}</em>}
            <strong>
              {maskBalance ? '•••••• ₫' : <AnimatedNumber value={wallet.netWorth} duration={500} formatFn={formatVndCompact} />}
            </strong>
            <ChevronRight size={14} aria-hidden="true" />
          </span>
        </div>
        <div className="pm-market-trigger__sub">
          <span className={`pm-market-trigger__news${headline?.direction === 'up' ? ' is-up' : ' is-down'}`}>
            {wallet.rank === 1
              ? 'Priority Top #1 toàn phòng'
              : wallet.rivalAbove
                ? `Hạng #${wallet.rank || '—'} · kém ${wallet.rivalAbove.name} ${formatVndCompact(wallet.rivalAbove.gap)}`
                : headline
                  ? `${headline.itemName} ${headline.changePct >= 0 ? '+' : ''}${headline.changePct}%`
                  : 'Đang tải giá chợ…'}
          </span>
          <span className="pm-market-trigger__rate">
            {activelyEarning ? `+${formatVndCompact(liveAccruedVnd)}…` : `+${formatVndCompact(wallet.ratePerMinute)}/p`}
          </span>
        </div>
      </button>

      <AnimatedModal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="WorkRank Private Banking · Chợ Công Sở"
        maxWidth={980}
        className="pm-tcb-modal"
      >
        <div className="pm-market pm-tcb">
          {/* Techcombank-style Obsidian Priority Account Card */}
          <div className="pm-tcb-card">
            <div className="pm-tcb-card__ribbon" aria-hidden="true" />
            <div className="pm-tcb-card__top">
              <div className="pm-tcb-card__brand">
                <BankDiamondMark size={22} />
                <div className="pm-tcb-card__brand-copy">
                  <strong>WORKRANK <b>PRIORITY</b></strong>
                  <div className="pm-tcb-card__acct">
                    <span>STK {accountFull}</span>
                    <button
                      type="button"
                      className="pm-tcb-icon-btn"
                      onClick={copyAccount}
                      aria-label="Sao chép số tài khoản"
                      title="Sao chép số tài khoản"
                    >
                      {copiedAcct ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="pm-tcb-card__badges">
                {activelyEarning ? (
                  <span className="pm-tcb-pill is-live">
                    <i aria-hidden="true" /> Sinh lời tự động · +{formatVndCompact(wallet.ratePerMinute)}/p
                  </span>
                ) : (
                  <span className="pm-tcb-pill">Bật nhạc để kích hoạt sinh lời +{formatVndCompact(wallet.ratePerMinute)}/p</span>
                )}
                {wallet.rank === 1 ? (
                  <span className="pm-tcb-pill is-gold">
                    <Trophy size={12} aria-hidden="true" /> Top #1 Tài Sản
                  </span>
                ) : wallet.rivalAbove ? (
                  <span className="pm-tcb-pill is-rival">
                    Hạng #{wallet.rank || '—'} · kém {wallet.rivalAbove.name} {formatVndCompact(wallet.rivalAbove.gap)}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="pm-tcb-card__body">
              <div className="pm-tcb-card__balance">
                <div className="pm-tcb-card__bal-label">
                  <span>Tổng tài sản khả dụng &amp; đầu tư</span>
                  <button
                    type="button"
                    className="pm-tcb-eye"
                    onClick={toggleMask}
                    aria-label={maskBalance ? 'Hiện số dư' : 'Ẩn số dư'}
                    title={maskBalance ? 'Hiện số dư' : 'Ẩn số dư'}
                  >
                    {maskBalance ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
                  </button>
                </div>
                <strong className="pm-tcb-card__amount">
                  {maskBalance
                    ? '•••••••• ₫'
                    : <AnimatedNumber value={wallet.netWorth} duration={600} formatFn={formatVnd} />}
                </strong>

                <div className="pm-tcb-sinhloi">
                  <div className="pm-tcb-sinhloi__row">
                    <span>
                      <ShieldCheck size={13} aria-hidden="true" />
                      {activelyEarning
                        ? <>Sinh lời tự động: <b>+{formatVnd(liveAccruedVnd)}</b></>
                        : 'Sinh lời tự động đang chờ phát nhạc'}
                    </span>
                    {activelyEarning && <em>Cộng số dư sau {liveSecondsLeft}s</em>}
                  </div>
                  <span className="pm-tcb-sinhloi__bar" aria-hidden="true">
                    <i style={{ transform: `scaleX(${activelyEarning ? liveAccrueRatio : 0})` }} />
                  </span>
                </div>
              </div>

              <div className="pm-tcb-card__metrics">
                <div>
                  <span>Tài khoản thanh toán</span>
                  <strong>
                    {maskBalance ? '•••••• ₫' : <AnimatedNumber value={wallet.balance} duration={500} formatFn={formatVnd} />}
                  </strong>
                </div>
                <div>
                  <span>Danh mục hàng hóa</span>
                  <strong>
                    {maskBalance ? '•••••• ₫' : <AnimatedNumber value={wallet.holdingsValue} duration={500} formatFn={formatVnd} />}
                  </strong>
                </div>
                <div>
                  <span>Thời lượng nghe hôm nay</span>
                  <strong>{formatListenDuration(liveTodaySec)}</strong>
                </div>
                <div>
                  <span>Hệ số lãi suất</span>
                  <strong>
                    ×{wallet.streakMultiplier}{roomMode === 'shared' ? ' · +25% Chung' : ''}
                  </strong>
                </div>
              </div>
            </div>

            {bankNotice && (
              <div className="pm-tcb-sms" role="status">
                <span>BIẾN ĐỘNG</span>
                <p>{bankNotice}</p>
              </div>
            )}
          </div>

          {headline && (
            <button
              type="button"
              className={`pm-market__news pm-tcb-news${headline.direction === 'up' ? ' is-up' : ' is-down'}`}
              onClick={() => selectItem(headline.itemKey)}
              title="Bấm để chọn nhanh mặt hàng đang có tin nóng"
            >
              <span className="pm-market__news-icon" aria-hidden="true">
                <Newspaper size={18} />
              </span>
              <div className="pm-market__news-body">
                <strong>
                  Tin thị trường · {headline.itemName} ({headline.changePct >= 0 ? '+' : ''}{headline.changePct}%)
                </strong>
                <p>{headline.text}</p>
              </div>
              <span className="pm-market__countdown" title="Bảng giá cập nhật đồng loạt mỗi 2 phút">
                <i className="pm-live-dot" aria-hidden="true" /> Đổi giá {countdown}
              </span>
            </button>
          )}

          <div className="pm-market__workspace">
            {/* Left: spacious 5-item market floor */}
            <div className="pm-market__floor">
              <div className="pm-market__section-head">
                <h3>Bảng giá trực tiếp</h3>
                <span>Cập nhật mỗi 2 phút · bấm món để giao dịch</span>
              </div>

              {loading && !data ? (
                <div className="pm-market__skeleton" aria-busy="true">
                  <Skeleton height={82} radius={12} />
                  <Skeleton height={82} radius={12} />
                  <Skeleton height={82} radius={12} />
                </div>
              ) : (
                <div className="pm-market__list" role="list" aria-label="Bảng giá hàng công sở">
                  {items.map((item) => {
                    const held = holdingMap.get(item.key);
                    const qtyHeld = held?.quantity || 0;
                    const up = item.changePct >= 0;
                    const active = selectedItem?.key === item.key;
                    const Icon = ITEM_ICONS[item.key] || Store;

                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="listitem"
                        className={`pm-mkt-card pm-tcb-item${active ? ' is-selected' : ''}${item.featured ? ' is-featured' : ''}`}
                        onClick={() => selectItem(item.key)}
                        aria-pressed={active}
                      >
                        <span className="pm-mkt-card__icon" aria-hidden="true">
                          <Icon size={20} />
                        </span>

                        <div className="pm-mkt-card__info">
                          <div className="pm-mkt-card__name">
                            <strong>{item.name}</strong>
                            {item.featured && <em className="pm-tcb-hot">Tin nóng</em>}
                          </div>
                          <div className="pm-mkt-card__meta">
                            <span>{item.tag}</span>
                            {qtyHeld > 0 && held && (
                              <span className={`pm-mkt-card__pos${held.pnl >= 0 ? ' is-up' : ' is-down'}`}>
                                Giữ {qtyHeld} · {held.pnl >= 0 ? '+' : ''}{formatVndCompact(held.pnl)} ({held.pnl >= 0 ? '+' : ''}{held.pnlPct}%)
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="pm-mkt-card__chart">
                          <Sparkline points={item.history} up={up} id={item.key} />
                          <small>{formatVndCompact(item.minPrice)} – {formatVndCompact(item.maxPrice)}</small>
                        </div>

                        <div className="pm-mkt-card__price">
                          <strong><AnimatedNumber value={item.price} duration={450} formatFn={formatVndCompact} /></strong>
                          <span className={`pm-mkt-delta${up ? ' is-up' : ' is-down'}`}>
                            {up ? <ArrowUpRight size={14} aria-hidden="true" /> : <ArrowDownRight size={14} aria-hidden="true" />}
                            {up ? '+' : ''}{item.changePct}%
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Techcombank-style Order Ticket + Live Đua Top Đại Gia / Kho hàng */}
            <div className="pm-market__desk">
              <form className="pm-order-ticket pm-tcb-ticket" onSubmit={submitOrder} aria-label="Phiếu đặt lệnh">
                <div className="pm-order-ticket__head">
                  <div className="pm-order-ticket__item">
                    <span className="pm-order-ticket__icon" aria-hidden="true">
                      <SelectedIcon size={18} />
                    </span>
                    <div>
                      <h4>{selectedItem?.name || 'Chọn mặt hàng'}</h4>
                      <span>
                        {selectedItem ? `${formatVnd(selectedItem.price)} / món` : '—'}
                        {heldQty > 0 ? ` · Đang giữ ${heldQty}` : ''}
                      </span>
                    </div>
                  </div>
                </div>

                <SegmentedControl
                  ariaLabel="Chọn mua hoặc bán"
                  value={tradeSide}
                  onChange={(next) => { setTradeSide(next); setQty(1); }}
                  options={SIDE_OPTIONS}
                />

                <div className="pm-order-ticket__qty">
                  <label htmlFor="pm-mkt-qty">Số lượng</label>
                  <div className="pm-qty-stepper">
                    <button
                      type="button"
                      aria-label="Giảm số lượng"
                      disabled={safeQty <= 1 || submitting}
                      onClick={() => setQty(Math.max(1, safeQty - 1))}
                    >
                      <Minus size={14} aria-hidden="true" />
                    </button>
                    <input
                      id="pm-mkt-qty"
                      type="number"
                      min={1}
                      max={10000}
                      value={qty}
                      onChange={(event) => setQty(event.target.value)}
                      inputMode="numeric"
                    />
                    <button
                      type="button"
                      aria-label="Tăng số lượng"
                      disabled={submitting || (maxForSide > 0 && safeQty >= maxForSide)}
                      onClick={() => setQty(safeQty + 1)}
                    >
                      <Plus size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="pm-order-ticket__presets">
                  {[1, 5, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`pm-preset-btn${safeQty === n ? ' is-active' : ''}`}
                      disabled={submitting || (maxForSide > 0 && n > maxForSide)}
                      onClick={() => applyPreset(n)}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="pm-preset-btn"
                    disabled={submitting || maxForSide < 2}
                    onClick={() => applyPreset('half')}
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    className="pm-preset-btn"
                    disabled={submitting || maxForSide < 1}
                    onClick={() => applyPreset('all')}
                  >
                    {tradeSide === 'buy' ? `Tất tay (${maxBuy})` : `Bán hết (${heldQty})`}
                  </button>
                </div>

                <div className="pm-order-ticket__calc">
                  <div>
                    <span>{tradeSide === 'buy' ? 'Thanh toán' : 'Tiền nhận về'}</span>
                    <strong>{formatVnd(orderTotal)}</strong>
                  </div>
                  {tradeSide === 'buy' ? (
                    <div>
                      <span>Số dư sau lệnh</span>
                      <strong>{maskBalance ? '•••••• ₫' : formatVnd(Math.max(0, wallet.balance - orderTotal))}</strong>
                    </div>
                  ) : (
                    <div>
                      <span>Lãi / lỗ dự kiến</span>
                      <strong className={estimatedPnl == null ? '' : estimatedPnl >= 0 ? 'is-up' : 'is-down'}>
                        {estimatedPnl == null
                          ? '—'
                          : `${estimatedPnl >= 0 ? '+' : ''}${formatVnd(estimatedPnl)}`}
                      </strong>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  className={`pm-order-submit pm-tcb-submit${tradeSide === 'sell' ? ' is-sell' : ''}`}
                  disabled={!canSubmit}
                >
                  {submitting && <Loader2 size={15} className="pm-spin" aria-hidden="true" />}
                  {tradeSide === 'buy'
                    ? (maxBuy < 1
                      ? 'Chưa đủ số dư — nghe thêm để nhận 200 ₫/p'
                      : `Xác nhận mua ${safeQty} · ${formatVndCompact(orderTotal)}`)
                    : (heldQty < 1
                      ? 'Bạn chưa giữ món này để bán'
                      : `Xác nhận bán ${safeQty} · ${formatVndCompact(orderTotal)}`)}
                </button>
              </form>

              <div className="pm-market-side pm-tcb-side">
                <div className="pm-market-side__head">
                  <SegmentedControl
                    ariaLabel="Đua top và kho hàng"
                    value={sideTab}
                    onChange={setSideTab}
                    options={[
                      { key: 'rich', label: 'Đua Top Đại Gia' },
                      { key: 'bag', label: holdings.length ? `Danh mục (${holdings.length})` : 'Danh mục' },
                    ]}
                  />
                  {wallet.activeListenersCount > 0 && (
                    <span className="pm-market-side__live">
                      <i className="pm-live-dot" aria-hidden="true" />
                      {wallet.activeListenersCount} thành viên đang nghe trực tiếp
                    </span>
                  )}
                </div>

                <TabTransition key={sideTab} minHeight={190}>
                  {sideTab === 'rich' ? (
                    leaderboard.length === 0 ? (
                      <div className="pm-market__empty">
                        <Trophy size={22} aria-hidden="true" />
                        <p>Chưa có ai lên bảng Đua Top</p>
                        <span>Bật nhạc nghe để kích hoạt tài khoản sinh lời 200 ₫/phút!</span>
                      </div>
                    ) : (
                      <FlipList className="pm-market__leaders" resetKey={sideTab} role="list" aria-label="Bảng xếp hạng Đua Top Đại Gia">
                        {leaderboard.map((entry) => {
                          const mine = Number(entry.userId) === Number(user?.id);
                          const liveEntryTotal = (entry.totalSeconds || 0) + (entry.isListening ? elapsedSec : 0);
                          const liveEntryToday = (entry.todaySeconds || 0) + (entry.isListening ? elapsedSec : 0);
                          return (
                            <div key={entry.userId} role="listitem" className={`pm-market-leader pm-tcb-leader${mine ? ' is-mine' : ''}${entry.rank === 1 ? ' is-top' : ''}`}>
                              <span className="pm-stats__rank">{entry.rank}</span>
                              <span className="pm-leader-avatar">
                                <DefaultAvatar
                                  src={entry.avatarUrl}
                                  name={entry.name}
                                  userId={entry.userId}
                                  size={28}
                                  shape="circle"
                                  alt={entry.name}
                                />
                                {entry.isListening && <i className="pm-live-dot is-ring" title="Đang bật nghe nhạc trực tiếp" />}
                              </span>
                              <div className="pm-market-leader__who">
                                <div className="pm-stats__line">
                                  <span className="pm-stats__name">{mine ? 'Bạn' : entry.name}</span>
                                  {entry.isListening && <em className="pm-leader-live">Đang nghe</em>}
                                  {entry.currentStreak > 0 && (
                                    <span className="pm-stats__streak" title={`Chuỗi ${entry.currentStreak} ngày`}>
                                      <Flame size={10} aria-hidden="true" /> {entry.currentStreak}
                                    </span>
                                  )}
                                </div>
                                <span className="pm-market-leader__sub">
                                  <Clock size={10} aria-hidden="true" />
                                  Nghe {formatListenDuration(liveEntryTotal)}
                                  {liveEntryToday > 0 ? ` · hôm nay ${formatListenDuration(liveEntryToday)}` : ''}
                                </span>
                              </div>
                              <strong className="pm-market-leader__worth">
                                <Coins size={13} aria-hidden="true" />
                                <AnimatedNumber value={entry.netWorth} duration={500} formatFn={formatVndCompact} />
                              </strong>
                            </div>
                          );
                        })}
                      </FlipList>
                    )
                  ) : holdings.length === 0 ? (
                    <div className="pm-market__empty">
                      <Package size={22} aria-hidden="true" />
                      <p>Danh mục đầu tư đang trống</p>
                      <span>Nghe nhạc 1 phút để nhận {formatVnd(wallet.ratePerMinute)}, rồi chọn mặt hàng bên trái để mua.</span>
                    </div>
                  ) : (
                    <div className="pm-market__bag" role="list" aria-label="Danh mục hàng hóa của bạn">
                      {holdings.map((item) => {
                        const gain = item.pnl >= 0;
                        return (
                          <button
                            key={item.itemKey}
                            type="button"
                            role="listitem"
                            className={`pm-bag-row${selectedItem?.key === item.itemKey ? ' is-selected' : ''}`}
                            onClick={() => selectItem(item.itemKey, 'sell')}
                            title="Bấm để mở sẵn phiếu bán món này"
                          >
                            <div className="pm-bag-row__info">
                              <strong>{item.name} <em>×{item.quantity}</em></strong>
                              <span>Vốn TB {formatVndCompact(item.avgCost)}</span>
                            </div>
                            <div className="pm-bag-row__val">
                              <strong>{formatVndCompact(item.marketValue)}</strong>
                              <span className={gain ? 'is-up' : 'is-down'}>
                                {gain ? '+' : ''}{formatVndCompact(item.pnl)} ({gain ? '+' : ''}{item.pnlPct}%)
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </TabTransition>
              </div>
            </div>
          </div>

          <p className="pm-market__footer">
            <TrendingUp size={14} aria-hidden="true" />
            <span>
              Sinh lời tự động <strong>200 ₫/phút</strong> khi nghe thật · Chuỗi 3 ngày ×1.2 · 7 ngày ×1.5 · 14 ngày ×2 ·{' '}
              {roomMode === 'shared' ? 'Đang ở Nghe chung (+25%)' : 'Vào Nghe chung để cộng thêm +25%'}.
            </span>
          </p>
        </div>
      </AnimatedModal>
    </>
  );
}
