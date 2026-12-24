import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight, ArrowUpRight, Candy, Check, Coffee, Copy, CupSoda,
  Disc3, Eye, EyeOff, Loader2, Minus, Package, Plus, Soup, Store, Trophy,
} from 'lucide-react';
import {
  AnimatedCollapse, AnimatedModal, AnimatedNumber, SegmentedControl, Skeleton, TabTransition,
} from '../ui';
import { usePrivateMedia } from '../../context/PrivateMediaContext';
import { useAuth } from '../../context/AuthContext';
import usePrivateMediaEconomy, { formatVnd, formatVndCompact } from '../../hooks/usePrivateMediaEconomy';
import ListeningStats, { formatListenDuration } from './ListeningStats';

export { formatVnd, formatVndCompact };

const ITEM_ICONS = {
  candy: Candy,
  noodle: Soup,
  coffee: Coffee,
  milktea: CupSoda,
  cassette: Disc3,
};

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Crisp double-diamond emblem for the Priority account strip only. */
function BankDiamondMark({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 20" fill="none" aria-hidden="true" className="pm-tcb-mark">
      <path d="M10 1.5L18.5 10L10 18.5L1.5 10L10 1.5Z" stroke="#E60012" strokeWidth="2.8" strokeLinejoin="miter" />
      <path d="M18 1.5L26.5 10L18 18.5L9.5 10L18 1.5Z" stroke="#E60012" strokeWidth="2.8" strokeLinejoin="miter" />
    </svg>
  );
}

/** Clean sparkline without extra range text clutter. */
function Sparkline({ points = [], up = true, id = 'spark' }) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const w = 112;
  const h = 32;
  const padX = 4;
  const padY = 4;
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
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <polygon fill={`url(#${gradId})`} points={area} />
      <polyline fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" points={line} />
      <circle cx={last[0]} cy={last[1]} r="2.6" fill="currentColor" />
    </svg>
  );
}

/**
 * Leaf 1-second clock so live accrual & ticker countdown never re-render the
 * modal body, sparklines, or parent Media page.
 */
function LiveAccrualProgress({ activelyEarning, fetchedAt, remainderSeconds = 0, ratePerMinute = 200 }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!activelyEarning) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [activelyEarning, fetchedAt]);

  const elapsed = activelyEarning ? Math.max(0, Math.min(59, Math.floor((now - fetchedAt) / 1000))) : 0;
  const cycleSec = activelyEarning ? Math.min(59, remainderSeconds + elapsed) : remainderSeconds;
  const accrued = Math.floor((cycleSec / 60) * ratePerMinute);
  const left = Math.max(1, 60 - cycleSec);
  const ratio = Math.min(1, cycleSec / 60);

  return (
    <div className="pm-acct-strip__accrue">
      <div className="pm-acct-strip__accrue-text">
        {activelyEarning ? (
          <>
            <span><i className="pm-live-dot" aria-hidden="true" /> Sinh lời <b>+{formatVndCompact(accrued)}</b></span>
            <em>+{ left }s</em>
          </>
        ) : (
          <span>Bật nhạc nhận +{formatVndCompact(ratePerMinute)}/p</span>
        )}
      </div>
      <span className="pm-acct-strip__bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${activelyEarning ? ratio : 0})` }} />
      </span>
    </div>
  );
}

function TickerCountdown({ nextTickAt }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!nextTickAt) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [nextTickAt]);

  return (
    <span className="pm-mkt-ticker__clock" title="Giá chợ cập nhật mỗi 2 phút">
      <i className="pm-live-dot" aria-hidden="true" />
      {nextTickAt ? formatCountdown(nextTickAt - now) : '--:--'}
    </span>
  );
}

/**
 * CHỢ CÔNG SỞ — Slim 1-Column Modal (720px)
 *
 *   - 1-row ~88px Obsidian account strip (eye mask, live accrual, rank chip)
 *   - 1-line market news ticker
 *   - 3 tabs: Sàn · Danh mục · Xếp hạng (shared ListeningStats component)
 *   - Inline AnimatedCollapse order drawer right below the clicked item
 */
export default function OfficeMarket({ open = false, onClose, economy: externalEconomy = null }) {
  const { user } = useAuth();
  const { roomMode } = usePrivateMedia();
  const fallbackEconomy = usePrivateMediaEconomy({ pollActive: !externalEconomy && open });
  const economy = externalEconomy || fallbackEconomy;

  const [tab, setTab] = useState('floor');
  const [expandedKey, setExpandedKey] = useState(null);
  const [qty, setQty] = useState(1);
  const [submittingKey, setSubmittingKey] = useState(null);
  const [copiedAcct, setCopiedAcct] = useState(false);

  const {
    loading,
    fetchedAt,
    executeTrade,
    wallet,
    market,
    holdings,
    activelyEarning,
    maskBalance,
    toggleMask,
  } = economy;

  const uidPad = String(user?.id || 1).padStart(4, '0');
  const accountFull = `1903 8868 ${uidPad}`;

  const copyAccount = async () => {
    try {
      await navigator.clipboard.writeText(accountFull.replace(/\s+/g, ''));
      setCopiedAcct(true);
      setTimeout(() => setCopiedAcct(false), 1800);
    } catch { /* ignore */ }
  };

  const holdingMap = useMemo(() => {
    const map = new Map();
    for (const item of holdings) map.set(item.itemKey, item);
    return map;
  }, [holdings]);

  const items = market?.items || [];
  const headline = market?.headline || null;
  const nextTickAt = market?.nextTickAt || 0;

  const toggleExpand = (itemKey) => {
    setExpandedKey((prev) => (prev === itemKey ? null : itemKey));
    setQty(1);
  };

  const jumpToHeadlineItem = () => {
    if (!headline?.itemKey) return;
    setTab('floor');
    setExpandedKey(headline.itemKey);
    setQty(1);
  };

  const handleOrder = async (itemKey, side, orderQty) => {
    const amount = Math.max(1, Math.min(10_000, Math.floor(Number(orderQty) || 1)));
    if (submittingKey) return;
    const busyId = `${side}:${itemKey}`;
    setSubmittingKey(busyId);
    await executeTrade({ itemKey, side, quantity: amount });
    setSubmittingKey(null);
  };

  return (
    <AnimatedModal
      isOpen={open}
      onClose={onClose}
      title="Chợ Công Sở"
      maxWidth={720}
      className="pm-market-modal"
    >
      <div className="pm-market-slim">
        {/* 1-row ~88px Obsidian + Crimson Account Strip */}
        <div className="pm-acct-strip">
          <div className="pm-acct-strip__ribbon" aria-hidden="true" />
          <div className="pm-acct-strip__left">
            <div className="pm-acct-strip__meta">
              <BankDiamondMark size={16} />
              <span className="pm-acct-strip__brand">PRIORITY</span>
              <span className="pm-acct-strip__stk">{accountFull}</span>
              <button
                type="button"
                className="pm-acct-strip__icon-btn"
                onClick={copyAccount}
                aria-label="Sao chép số tài khoản"
                title="Sao chép số tài khoản"
              >
                {copiedAcct ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className="pm-acct-strip__icon-btn"
                onClick={toggleMask}
                aria-label={maskBalance ? 'Hiện số dư' : 'Ẩn số dư'}
                title={maskBalance ? 'Hiện số dư' : 'Ẩn số dư'}
              >
                {maskBalance ? <Eye size={12} aria-hidden="true" /> : <EyeOff size={12} aria-hidden="true" />}
              </button>
            </div>
            <strong className="pm-acct-strip__amount">
              {maskBalance
                ? '•••••••• ₫'
                : <AnimatedNumber value={wallet.netWorth} duration={550} formatFn={formatVnd} />}
            </strong>
          </div>

          <div className="pm-acct-strip__right">
            {wallet.rank === 1 ? (
              <span className="pm-acct-strip__rank is-gold">
                <Trophy size={11} aria-hidden="true" /> Top #1 Tài Sản
              </span>
            ) : wallet.rivalAbove ? (
              <span className="pm-acct-strip__rank">
                Hạng #{wallet.rank || '—'} · kém {wallet.rivalAbove.name} {formatVndCompact(wallet.rivalAbove.gap)}
              </span>
            ) : null}

            <LiveAccrualProgress
              activelyEarning={activelyEarning}
              fetchedAt={fetchedAt}
              remainderSeconds={wallet.remainderSeconds}
              ratePerMinute={wallet.ratePerMinute}
            />
          </div>
        </div>

        {/* 1-line Market Ticker */}
        {headline && (
          <button
            type="button"
            className={`pm-mkt-ticker${headline.direction === 'up' ? ' is-up' : ' is-down'}`}
            onClick={jumpToHeadlineItem}
            title="Bấm để mở món đang có tin thị trường"
          >
            <em className="pm-mkt-ticker__tag">TIN</em>
            <span className="pm-mkt-ticker__text">{headline.text}</span>
            <TickerCountdown nextTickAt={nextTickAt} />
          </button>
        )}

        {/* 3 Clean Tabs */}
        <div className="pm-market-slim__tabs">
          <SegmentedControl
            ariaLabel="Khu vực Chợ Công Sở"
            value={tab}
            onChange={setTab}
            options={[
              { key: 'floor', label: 'Sàn' },
              { key: 'bag', label: holdings.length ? `Danh mục (${holdings.length})` : 'Danh mục' },
              { key: 'rich', label: 'Xếp hạng' },
            ]}
          />
        </div>

        <TabTransition key={tab} minHeight={310}>
          {loading && !items.length ? (
            <div className="pm-market__skeleton" aria-busy="true">
              <Skeleton height={64} radius={10} />
              <Skeleton height={64} radius={10} />
              <Skeleton height={64} radius={10} />
            </div>
          ) : tab === 'floor' ? (
            <div className="pm-floor-list" role="list" aria-label="Bảng giá mặt hàng">
              {items.map((item) => {
                const held = holdingMap.get(item.key);
                const heldQty = held?.quantity || 0;
                const up = item.changePct >= 0;
                const isExpanded = expandedKey === item.key;
                const Icon = ITEM_ICONS[item.key] || Store;

                const maxBuy = item.price > 0 ? Math.floor(wallet.balance / item.price) : 0;
                const maxPreset = maxBuy > 0 ? maxBuy : heldQty;
                const safeQty = Math.max(1, Math.min(10_000, Math.floor(Number(qty) || 1)));
                const buyQty = maxBuy > 0 ? Math.min(safeQty, maxBuy) : safeQty;
                const sellQty = heldQty > 0 ? Math.min(safeQty, heldQty) : 1;
                const buyTotal = item.price * buyQty;
                const sellTotal = item.price * sellQty;
                const buyBusy = submittingKey === `buy:${item.key}`;
                const sellBusy = submittingKey === `sell:${item.key}`;

                return (
                  <div
                    key={item.key}
                    role="listitem"
                    className={`pm-floor-item${isExpanded ? ' is-open' : ''}`}
                  >
                    <button
                      type="button"
                      className="pm-floor-item__head"
                      onClick={() => toggleExpand(item.key)}
                      aria-expanded={isExpanded}
                    >
                      <span className="pm-floor-item__icon" aria-hidden="true">
                        <Icon size={18} />
                      </span>

                      <div className="pm-floor-item__info">
                        <div className="pm-floor-item__title">
                          <strong>{item.name}</strong>
                          {item.featured && <em className="pm-floor-item__hot">Tin nóng</em>}
                        </div>
                        <div className="pm-floor-item__sub">
                          <span>{item.tag}</span>
                          {heldQty > 0 && held && (
                            <span className={`pm-floor-item__pos${held.pnl >= 0 ? ' is-up' : ' is-down'}`}>
                              Giữ {heldQty} · {held.pnl >= 0 ? '+' : ''}{formatVndCompact(held.pnl)}
                            </span>
                          )}
                        </div>
                      </div>

                      <Sparkline points={item.history} up={up} id={item.key} />

                      <div className="pm-floor-item__price">
                        <strong><AnimatedNumber value={item.price} duration={400} formatFn={formatVndCompact} /></strong>
                        <span className={`pm-mkt-delta${up ? ' is-up' : ' is-down'}`}>
                          {up ? <ArrowUpRight size={13} aria-hidden="true" /> : <ArrowDownRight size={13} aria-hidden="true" />}
                          {up ? '+' : ''}{item.changePct}%
                        </span>
                      </div>
                    </button>

                    <AnimatedCollapse isOpen={isExpanded}>
                      <fieldset
                        className="pm-floor-drawer"
                        disabled={!isExpanded || Boolean(submittingKey)}
                        aria-hidden={!isExpanded}
                        inert={!isExpanded ? '' : undefined}
                      >
                        <div className="pm-floor-drawer__qty">
                          <div className="pm-qty-stepper pm-qty-stepper--sm">
                            <button
                              type="button"
                              aria-label="Giảm số lượng"
                              disabled={safeQty <= 1}
                              onClick={() => setQty(Math.max(1, safeQty - 1))}
                            >
                              <Minus size={13} aria-hidden="true" />
                            </button>
                            <input
                              type="number"
                              min={1}
                              max={10000}
                              value={qty}
                              aria-label={`Số lượng ${item.name}`}
                              onChange={(event) => setQty(event.target.value)}
                              inputMode="numeric"
                            />
                            <button
                              type="button"
                              aria-label="Tăng số lượng"
                              onClick={() => setQty(safeQty + 1)}
                            >
                              <Plus size={13} aria-hidden="true" />
                            </button>
                          </div>

                          <div className="pm-floor-drawer__chips">
                            {[1, 5, 10].map((n) => (
                              <button
                                key={n}
                                type="button"
                                className={`pm-preset-chip${safeQty === n ? ' is-active' : ''}`}
                                onClick={() => setQty(n)}
                              >
                                {n}
                              </button>
                            ))}
                            <button
                              type="button"
                              className={`pm-preset-chip${maxPreset > 0 && safeQty === maxPreset ? ' is-active' : ''}`}
                              disabled={maxPreset < 1}
                              onClick={() => setQty(Math.max(1, maxPreset))}
                            >
                              Tối đa{maxPreset > 0 ? ` (${maxPreset})` : ''}
                            </button>
                          </div>
                        </div>

                        <div className="pm-floor-drawer__actions">
                          <button
                            type="button"
                            className="pm-trade-btn is-buy"
                            disabled={maxBuy < 1 || safeQty > maxBuy}
                            onClick={() => handleOrder(item.key, 'buy', buyQty)}
                          >
                            {buyBusy && <Loader2 size={13} className="pm-spin" aria-hidden="true" />}
                            {maxBuy < 1
                              ? 'Chưa đủ số dư'
                              : `Mua ${buyQty} · ${formatVndCompact(buyTotal)}`}
                          </button>

                          {heldQty > 0 && (
                            <>
                              <button
                                type="button"
                                className="pm-trade-btn is-sell"
                                onClick={() => handleOrder(item.key, 'sell', sellQty)}
                              >
                                {sellBusy && <Loader2 size={13} className="pm-spin" aria-hidden="true" />}
                                Bán {sellQty} · {formatVndCompact(sellTotal)}
                              </button>
                              {heldQty > sellQty && (
                                <button
                                  type="button"
                                  className="pm-trade-btn is-ghost"
                                  onClick={() => handleOrder(item.key, 'sell', heldQty)}
                                >
                                  Bán hết ({heldQty})
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </fieldset>
                    </AnimatedCollapse>
                  </div>
                );
              })}
            </div>
          ) : tab === 'bag' ? (
            <div className="pm-bag-tab">
              <div className="pm-bag-metrics">
                <div>
                  <span>Tiền mặt</span>
                  <strong>{maskBalance ? '•••••• ₫' : formatVnd(wallet.balance)}</strong>
                </div>
                <div>
                  <span>Danh mục hàng</span>
                  <strong>{maskBalance ? '•••••• ₫' : formatVnd(wallet.holdingsValue)}</strong>
                </div>
                <div>
                  <span>Nghe hôm nay</span>
                  <strong>{formatListenDuration(wallet.todaySeconds || 0)}</strong>
                </div>
                <div>
                  <span>Hệ số thưởng</span>
                  <strong>×{wallet.streakMultiplier}{roomMode === 'shared' ? ' · +25%' : ''}</strong>
                </div>
              </div>

              {holdings.length === 0 ? (
                <div className="pm-market__empty">
                  <Package size={22} aria-hidden="true" />
                  <p>Danh mục đang trống</p>
                  <span>Nghe nhạc nhận +{formatVndCompact(wallet.ratePerMinute)}/phút rồi qua tab Sàn để mua hàng.</span>
                </div>
              ) : (
                <div className="pm-market__bag" role="list" aria-label="Danh mục hàng hóa của bạn">
                  {holdings.map((item) => {
                    const gain = item.pnl >= 0;
                    const sellBusy = submittingKey === `sell:${item.itemKey}`;
                    return (
                      <div key={item.itemKey} role="listitem" className="pm-bag-item">
                        <div className="pm-bag-row__info">
                          <strong>{item.name} <em>×{item.quantity}</em></strong>
                          <span>Vốn TB {formatVndCompact(item.avgCost)} · Giá chợ {formatVndCompact(item.currentPrice)}</span>
                        </div>
                        <div className="pm-bag-row__val">
                          <strong>{formatVndCompact(item.marketValue)}</strong>
                          <span className={gain ? 'is-up' : 'is-down'}>
                            {gain ? '+' : ''}{formatVndCompact(item.pnl)} ({gain ? '+' : ''}{item.pnlPct}%)
                          </span>
                        </div>
                        <div className="pm-bag-item__actions">
                          <button
                            type="button"
                            className="pm-preset-chip"
                            disabled={Boolean(submittingKey)}
                            onClick={() => handleOrder(item.itemKey, 'sell', 1)}
                          >
                            {sellBusy ? <Loader2 size={12} className="pm-spin" aria-hidden="true" /> : 'Bán 1'}
                          </button>
                          {item.quantity > 1 && (
                            <button
                              type="button"
                              className="pm-preset-chip"
                              disabled={Boolean(submittingKey)}
                              onClick={() => handleOrder(item.itemKey, 'sell', item.quantity)}
                            >
                              Bán hết
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <ListeningStats
              embedded
              economy={economy}
              defaultMetric="wealth"
              showStreakStrip={false}
              visible={open && tab === 'rich'}
            />
          )}
        </TabTransition>
      </div>
    </AnimatedModal>
  );
}
