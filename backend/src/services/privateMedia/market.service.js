'use strict';

/**
 * PRIVATE MEDIA — CHỢ CÔNG SỞ (PLAYFUL OFFICE GOODS MARKET)
 *
 * Earns 200đ per verified minute of real PLAYING time (multiplied by daily
 * streak and +25% bonus in the shared listening room). Everyone sees the exact
 * same 15-minute deterministic market tick and humorous "Tin Vỉa Hè" headline.
 *
 * Pure server authority:
 *   - Prices are computed deterministically from the 15-minute bucket index.
 *   - Buy/sell executes inside a single transaction with balance/qty checks.
 *   - No scraping, no external calls, no cron drift.
 */

const crypto = require('node:crypto');
const { Op } = require('sequelize');
const {
  User,
  PrivateMediaWallet: Wallet,
  PrivateMediaHolding: Holding,
  PrivateMediaListenStat: ListenStat,
} = require('../../models');
const transaction = require('../typingTransaction');
const chatTime = require('./chatTime');
const realtime = require('./realtime.service');

const BASE_RATE_PER_MIN = 200;
const REWARD_UNIT_SECONDS = 60;
const SHARED_ROOM_BONUS = 1.25;
const BUCKET_MS = 2 * 60 * 1000; // 2-minute live market ticks
const HISTORY_LEN = 12; // 24 minutes of live sparkline points
const MAX_TRADE_QTY = 10_000;

const MARKET_ITEMS = Object.freeze([
  {
    key: 'candy',
    name: 'Kẹo Chống Buồn Ngủ',
    tag: 'Dễ vào vốn',
    basePrice: 220,
    minPrice: 100,
    maxPrice: 460,
    volatility: 0.14,
    peakHours: [13, 14, 15],
    upNews: [
      'Sau bữa cơm trưa ai cũng díp mắt, Kẹo Chống Buồn Ngủ cháy hàng!',
      'Họp giao ban kéo dài bất ngờ, dân văn phòng gom sạch Kẹo Chống Buồn Ngủ!',
      'Tin vỉa hè: Sếp sắp kiểm tra deadline, Kẹo Chống Buồn Ngủ tăng phi mã!',
    ],
    downNews: [
      'Cả phòng vừa ngủ trưa đẫy giấc, Kẹo Chống Buồn Ngủ ế ẩm nhẹ.',
      'Tin vỉa hè: Hôm nay thứ Sáu tâm trạng phơi phới, giá Kẹo hạ nhiệt.',
    ],
  },
  {
    key: 'noodle',
    name: 'Mì Tôm Trứng',
    tag: 'Cứu đói',
    basePrice: 450,
    minPrice: 200,
    maxPrice: 980,
    volatility: 0.16,
    peakHours: [11, 16, 17, 18],
    upNews: [
      'Trời bất ngờ đổ mưa rào, Mì Tôm Trứng tăng vọt khắp các tầng!',
      'Gần cuối tháng chờ ngày ting ting lương, Mì Tôm Trứng lập đỉnh mới!',
      'Tin vỉa hè: Có người vừa úp mì thơm lừng cả phòng, giá tăng mạnh!',
    ],
    downNews: [
      'Hôm nay có tiệc liên hoan công ty, Mì Tôm Trứng tạm giảm giá.',
      'Tin vỉa hè: Tủ pantry mới nhập thêm bánh mì, giá Mì hạ nhiệt.',
    ],
  },
  {
    key: 'coffee',
    name: 'Cà Phê Muối',
    tag: 'Sáng & chiều',
    basePrice: 800,
    minPrice: 360,
    maxPrice: 1800,
    volatility: 0.18,
    peakHours: [8, 9, 10, 13],
    upNews: [
      'Họp sáng kéo dài 2 tiếng, Cà Phê Muối tăng dựng đứng!',
      'Tin vỉa hè: Quán quen dưới sảnh hết đá, Cà Phê Muối sốt giá!',
      'Đầu tuần ai cũng cần tỉnh táo, dân tình gom mạnh Cà Phê Muối!',
    ],
    downNews: [
      'Sếp vừa mời trà đá miễn phí, Cà Phê Muối quay đầu giảm.',
      'Tin vỉa hè: Quán đối diện mở khuyến mãi mua 1 tặng 1, giá Cà Phê tụt nhẹ.',
    ],
  },
  {
    key: 'milktea',
    name: 'Trà Sữa Full Topping',
    tag: 'Biến động mạnh',
    basePrice: 1200,
    minPrice: 520,
    maxPrice: 2800,
    volatility: 0.22,
    peakHours: [14, 15, 16],
    upNews: [
      '15h chiều cả phòng đồng loạt thèm ngọt, Trà Sữa Full Topping bay nóc!',
      'Tin vỉa hè: Có người vừa chốt deal lớn khao trà sữa, giá đẩy cao kỷ lục!',
      'Trân châu trắng khan hàng toàn khu vực, Trà Sữa tăng mạnh!',
    ],
    downNews: [
      'Hội văn phòng đồng loạt tuyên bố "hôm nay giảm cân", Trà Sữa xả hàng!',
      'Tin vỉa hè: Trời mát bất thường, sức mua Trà Sữa chững lại.',
    ],
  },
  {
    key: 'cassette',
    name: 'Băng Cassette Cổ',
    tag: 'Hàng hiếm',
    basePrice: 2200,
    minPrice: 850,
    maxPrice: 5400,
    volatility: 0.27,
    peakHours: [20, 21, 22],
    upNews: [
      'Trend nghe nhạc hoài niệm bùng nổ, Băng Cassette Cổ tăng cực gắt!',
      'Tin vỉa hè: Phát hiện bản thu hiếm trong kho cũ, giới sưu tầm gom sạch Cassette!',
      'Phòng nghe mở toàn nhạc xưa, Băng Cassette Cổ nhảy vọt!',
    ],
    downNews: [
      'Bỗng dưng ai cũng chuyển sang nghe nhạc remix, Băng Cassette Cổ lao dốc!',
      'Tin vỉa hè: Nhiều người chốt lời mạnh tay, giá Băng Cassette Cổ điều chỉnh sâu.',
    ],
  },
]);

const ITEM_MAP = new Map(MARKET_ITEMS.map((item) => [item.key, item]));

class MarketError extends Error {
  constructor(code, message, status = 400) {
    super(message || code);
    this.name = 'MarketError';
    this.code = code;
    this.status = status;
  }
}
const fail = (code, message, status) => { throw new MarketError(code, message, status); };

/** Deterministic float in [0, 1) from a string seed. */
function hashUnit(seed) {
  const digest = crypto.createHash('sha256').update(String(seed)).digest();
  return digest.readUInt32BE(0) / 0x100000000;
}

function streakMultiplier(streak) {
  const days = Number(streak) || 0;
  if (days >= 14) return 2.0;
  if (days >= 7) return 1.5;
  if (days >= 3) return 1.2;
  return 1.0;
}

function ratePerMinute({ currentStreak = 0, room = 'private' } = {}) {
  const mult = streakMultiplier(currentStreak);
  const roomMult = room === 'shared' ? SHARED_ROOM_BONUS : 1.0;
  return Math.round(BASE_RATE_PER_MIN * mult * roomMult);
}

/** Vietnam hour (0..23) for a given epoch ms. */
function vnHourAt(ms) {
  const vnMs = ms + 7 * 3600 * 1000;
  return new Date(vnMs).getUTCHours();
}

/** Deterministic featured Tin Vỉa Hè event for a 15-minute bucket. */
function bucketNewsEvent(bucket) {
  const itemIdx = Math.floor(hashUnit(`news:item:${bucket}`) * MARKET_ITEMS.length);
  const item = MARKET_ITEMS[itemIdx];
  const isUp = hashUnit(`news:dir:${bucket}`) >= 0.42; // slight optimistic bias
  const pool = isUp ? item.upNews : item.downNews;
  const text = pool[Math.floor(hashUnit(`news:text:${bucket}`) * pool.length)];
  const shock = isUp
    ? 0.16 + hashUnit(`news:mag:${bucket}`) * 0.22 // +16% .. +38%
    : -(0.14 + hashUnit(`news:mag:${bucket}`) * 0.16); // -14% .. -30%
  return {
    bucket,
    itemKey: item.key,
    itemName: item.name,
    direction: isUp ? 'up' : 'down',
    shock,
    text,
  };
}

/** Round prices to clean 10đ increments so trading feels crisp in VND. */
function roundVnd(value) {
  return Math.max(10, Math.round(value / 10) * 10);
}

/**
 * Compute deterministic shared prices + 12-bucket sparkline + Tin Vỉa Hè
 * for the given timestamp. Every client sees the exact same numbers.
 */
function getMarketSnapshot(now = Date.now()) {
  const ms = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const currentBucket = Math.floor(ms / BUCKET_MS);
  const warmup = 24;
  const startBucket = currentBucket - (HISTORY_LEN - 1) - warmup;

  const prices = new Map(MARKET_ITEMS.map((item) => [item.key, item.basePrice]));
  const histories = new Map(MARKET_ITEMS.map((item) => [item.key, []]));
  let latestNews = null;

  for (let b = startBucket; b <= currentBucket; b += 1) {
    const news = bucketNewsEvent(b);
    const hour = vnHourAt(b * BUCKET_MS);
    if (b === currentBucket) latestNews = news;

    for (const item of MARKET_ITEMS) {
      const prev = prices.get(item.key);
      // Mean-reversion keeps prices bouncing realistically instead of pinning.
      const reversion = (item.basePrice - prev) / item.basePrice * 0.22;
      const noise = (hashUnit(`walk:${item.key}:${b}`) - 0.5) * 2 * item.volatility;
      const timeBias = item.peakHours.includes(hour) ? 0.045 : -0.01;
      const shock = news.itemKey === item.key ? news.shock : 0;

      const rawNext = prev * (1 + reversion + noise + timeBias + shock);
      const clamped = roundVnd(Math.min(item.maxPrice, Math.max(item.minPrice, rawNext)));
      prices.set(item.key, clamped);

      if (b > currentBucket - HISTORY_LEN) {
        histories.get(item.key).push(clamped);
      }
    }
  }

  const items = MARKET_ITEMS.map((item) => {
    const history = histories.get(item.key);
    const price = history[history.length - 1] ?? item.basePrice;
    const prevPrice = history.length >= 2 ? history[history.length - 2] : item.basePrice;
    const changePct = prevPrice > 0 ? Math.round(((price - prevPrice) / prevPrice) * 1000) / 10 : 0;
    return {
      key: item.key,
      name: item.name,
      tag: item.tag,
      price,
      prevPrice,
      changePct,
      minPrice: item.minPrice,
      maxPrice: item.maxPrice,
      history,
      featured: latestNews?.itemKey === item.key,
    };
  });

  const featuredItem = items.find((item) => item.key === latestNews?.itemKey);
  return {
    bucket: currentBucket,
    bucketMs: BUCKET_MS,
    nextTickAt: (currentBucket + 1) * BUCKET_MS,
    serverNow: ms,
    headline: {
      itemKey: latestNews.itemKey,
      itemName: latestNews.itemName,
      direction: latestNews.direction,
      changePct: featuredItem?.changePct ?? 0,
      text: latestNews.text,
    },
    items,
  };
}

/**
 * Credit verified listening seconds into the user's wallet.
 * Pays 200đ per completed 60 seconds, multiplied by daily streak & shared room.
 */
async function creditListeningReward({ userId, seconds, currentStreak = 0, room = 'private' }) {
  const uid = Number(userId);
  const delta = Math.max(0, Math.round(Number(seconds) || 0));
  if (!uid || !delta) return { earned: 0 };

  const result = await transaction(async (t) => {
    const [wallet] = await Wallet.findOrCreate({
      where: { userId: uid },
      defaults: { balance: 0, totalEarned: 0, remainderSeconds: 0 },
      transaction: t,
    });
    const totalPending = (Number(wallet.remainderSeconds) || 0) + delta;
    const minutes = Math.floor(totalPending / REWARD_UNIT_SECONDS);
    const remainder = totalPending % REWARD_UNIT_SECONDS;
    const rate = ratePerMinute({ currentStreak, room });
    const earned = minutes > 0 ? minutes * rate : 0;

    await wallet.update({
      balance: Number(wallet.balance) + earned,
      totalEarned: Number(wallet.totalEarned) + earned,
      remainderSeconds: remainder,
    }, { transaction: t });

    return {
      earned,
      balance: Number(wallet.balance),
      remainderSeconds: remainder,
      ratePerMinute: rate,
    };
  });

  if (result.earned > 0) {
    realtime.broadcastToUser(uid, 'private-media:wallet-earned', {
      earned: result.earned,
      balance: result.balance,
      ratePerMinute: result.ratePerMinute,
    });
    realtime.broadcastMarketUpdated?.();
  }
  return result;
}

/** Execute a buy or sell trade at the current shared market price. */
async function executeTrade({ userId, itemKey, side, quantity, now = Date.now() }) {
  const uid = Number(userId);
  const key = String(itemKey || '').trim().toLowerCase();
  const action = String(side || '').trim().toLowerCase();
  const qty = Math.floor(Number(quantity));

  if (!uid) fail('UNAUTHORIZED', 'Không xác định được tài khoản', 401);
  if (!ITEM_MAP.has(key)) fail('INVALID_ITEM', 'Mặt hàng không tồn tại');
  if (action !== 'buy' && action !== 'sell') fail('INVALID_SIDE', 'Loại giao dịch không hợp lệ');
  if (!Number.isFinite(qty) || qty < 1 || qty > MAX_TRADE_QTY) {
    fail('INVALID_QUANTITY', `Số lượng phải từ 1 đến ${MAX_TRADE_QTY}`);
  }

  const snapshot = getMarketSnapshot(now);
  const marketItem = snapshot.items.find((entry) => entry.key === key);
  const unitPrice = marketItem.price;

  const tradeResult = await transaction(async (t) => {
    const [wallet] = await Wallet.findOrCreate({
      where: { userId: uid },
      defaults: { balance: 0, totalEarned: 0, remainderSeconds: 0 },
      transaction: t,
    });
    const [holding] = await Holding.findOrCreate({
      where: { userId: uid, itemKey: key },
      defaults: { quantity: 0, avgCost: 0 },
      transaction: t,
    });

    const curBalance = Number(wallet.balance) || 0;
    const curQty = Number(holding.quantity) || 0;
    const curAvg = Number(holding.avgCost) || 0;

    if (action === 'buy') {
      const totalCost = unitPrice * qty;
      if (curBalance < totalCost) {
        fail('INSUFFICIENT_BALANCE', `Không đủ tiền (cần ${totalCost.toLocaleString('vi-VN')}đ, hiện có ${curBalance.toLocaleString('vi-VN')}đ)`);
      }
      const nextQty = curQty + qty;
      const nextAvg = nextQty > 0 ? ((curQty * curAvg) + totalCost) / nextQty : 0;
      await wallet.update({ balance: curBalance - totalCost }, { transaction: t });
      await holding.update({ quantity: nextQty, avgCost: nextAvg }, { transaction: t });
      return {
        side: 'buy',
        itemKey: key,
        itemName: marketItem.name,
        quantity: qty,
        unitPrice,
        totalAmount: totalCost,
        realizedPnl: null,
        balance: curBalance - totalCost,
        holdingQuantity: nextQty,
      };
    }

    if (curQty < qty) {
      fail('INSUFFICIENT_HOLDINGS', `Bạn chỉ đang giữ ${curQty} ${marketItem.name}`);
    }
    const revenue = unitPrice * qty;
    const realizedPnl = Math.round((unitPrice - curAvg) * qty);
    const nextQty = curQty - qty;
    await wallet.update({ balance: curBalance + revenue }, { transaction: t });
    await holding.update({
      quantity: nextQty,
      avgCost: nextQty > 0 ? curAvg : 0,
    }, { transaction: t });

    return {
      side: 'sell',
      itemKey: key,
      itemName: marketItem.name,
      quantity: qty,
      unitPrice,
      totalAmount: revenue,
      realizedPnl,
      balance: curBalance + revenue,
      holdingQuantity: nextQty,
    };
  });

  realtime.broadcastMarketUpdated?.();
  const state = await getMarketState({ userId: uid, now });
  return { trade: tradeResult, state };
}

/** Full Chợ Công Sở state: live market + caller wallet/holdings + Top Đại Gia. */
async function getMarketState({ userId, room = 'private', now = Date.now(), limit = 15 } = {}) {
  const uid = Number(userId) || 0;
  const max = Math.min(Math.max(Number(limit) || 15, 1), 50);

  // Flush the caller's listening buffer so any newly completed minute shows up now.
  if (uid) {
    const listenStats = require('./listenStats.service');
    await listenStats.flushUser(uid, now instanceof Date ? now.getTime() : Number(now) || Date.now()).catch(() => {});
  }

  const market = getMarketSnapshot(now);
  const priceByKey = new Map(market.items.map((item) => [item.key, item.price]));
  const today = chatTime.dayKey(new Date(market.serverNow));

  const { PrivateMediaListenDay: ListenDay } = require('../../models');
  const [wallets, holdings, listenStatsRows, todayListenRows] = await Promise.all([
    Wallet.findAll(),
    Holding.findAll({ where: { quantity: { [Op.gt]: 0 } } }),
    ListenStat.findAll(),
    ListenDay.findAll({ where: { day: today, seconds: { [Op.gt]: 0 } } }),
  ]);

  const walletMap = new Map(wallets.map((w) => [Number(w.userId), w]));
  const statMap = new Map(listenStatsRows.map((s) => [Number(s.userId), s]));
  const todayMap = new Map(todayListenRows.map((d) => [Number(d.userId), Number(d.seconds) || 0]));
  const holdingsByUser = new Map();
  for (const row of holdings) {
    const id = Number(row.userId);
    if (!holdingsByUser.has(id)) holdingsByUser.set(id, []);
    holdingsByUser.get(id).push(row);
  }

  const userIds = [...new Set([...walletMap.keys(), ...holdingsByUser.keys(), ...statMap.keys(), ...todayMap.keys()])];
  const users = userIds.length
    ? await User.findAll({ where: { id: { [Op.in]: userIds } }, attributes: ['id', 'name', 'avatarUrl'] })
    : [];
  const userMap = new Map(users.map((u) => [Number(u.id), u]));

  const listenStatsSvc = require('./listenStats.service');
  const buildUserHoldings = (id) => (holdingsByUser.get(id) || [])
    .filter((row) => ITEM_MAP.has(row.itemKey) && Number(row.quantity) > 0)
    .map((row) => {
      const qty = Number(row.quantity) || 0;
      const avgCost = Number(row.avgCost) || 0;
      const currentPrice = priceByKey.get(row.itemKey) || 0;
      const marketValue = currentPrice * qty;
      const costBasis = avgCost * qty;
      const pnl = Math.round(marketValue - costBasis);
      const pnlPct = costBasis > 0 ? Math.round((pnl / costBasis) * 1000) / 10 : 0;
      return {
        itemKey: row.itemKey,
        name: ITEM_MAP.get(row.itemKey).name,
        quantity: qty,
        avgCost: Math.round(avgCost),
        currentPrice,
        marketValue,
        pnl,
        pnlPct,
      };
    });

  const entries = userIds.map((id) => {
    const w = walletMap.get(id);
    const u = userMap.get(id);
    const stat = statMap.get(id);
    const balance = Number(w?.balance) || 0;
    const list = buildUserHoldings(id);
    const holdingsValue = list.reduce((sum, item) => sum + item.marketValue, 0);
    const netWorth = balance + holdingsValue;
    const pendingSec = listenStatsSvc.pendingSecondsFor(id);
    const todaySeconds = (todayMap.get(id) || 0) + pendingSec;
    const totalSeconds = (Number(stat?.totalSeconds) || 0) + pendingSec;
    const isListening = listenStatsSvc.isUserListeningNow(id, market.serverNow);
    return {
      userId: id,
      name: u?.name || `Thành viên #${id}`,
      avatarUrl: u?.avatarUrl || null,
      balance,
      holdingsValue,
      netWorth,
      todaySeconds,
      totalSeconds,
      isListening,
      currentStreak: listenStatsSvc.effectiveStreak(stat, today),
    };
  }).filter((entry) => entry.netWorth > 0 || entry.totalSeconds > 0);

  entries.sort((a, b) => (
    (b.netWorth - a.netWorth)
    || (b.totalSeconds - a.totalSeconds)
    || (b.balance - a.balance)
    || (a.userId - b.userId)
  ));
  const ranked = entries.map((entry, index) => ({ rank: index + 1, ...entry }));

  const myWalletRow = walletMap.get(uid);
  const myStatRow = statMap.get(uid);
  const myStreak = listenStatsSvc.effectiveStreak(myStatRow, today);
  const myHoldings = buildUserHoldings(uid);
  const myHoldingsValue = myHoldings.reduce((sum, item) => sum + item.marketValue, 0);
  const myBalance = Number(myWalletRow?.balance) || 0;
  const myNetWorth = myBalance + myHoldingsValue;
  const myIndex = ranked.findIndex((entry) => entry.userId === uid);
  const myRank = myIndex >= 0 ? myIndex + 1 : null;
  const ahead = myIndex > 0 ? ranked[myIndex - 1] : (myIndex < 0 && ranked.length > 0 ? ranked[ranked.length - 1] : null);
  const rivalAbove = ahead ? {
    rank: ahead.rank,
    userId: ahead.userId,
    name: ahead.name,
    netWorth: ahead.netWorth,
    gap: Math.max(0, ahead.netWorth - myNetWorth),
  } : null;

  const myPendingSec = listenStatsSvc.pendingSecondsFor(uid);
  const myRemainder = ((Number(myWalletRow?.remainderSeconds) || 0) + myPendingSec) % REWARD_UNIT_SECONDS;

  return {
    market,
    wallet: {
      balance: myBalance,
      totalEarned: Number(myWalletRow?.totalEarned) || 0,
      holdingsValue: myHoldingsValue,
      netWorth: myNetWorth,
      remainderSeconds: myRemainder,
      secondsToNextReward: REWARD_UNIT_SECONDS - myRemainder,
      todaySeconds: (todayMap.get(uid) || 0) + myPendingSec,
      totalSeconds: (Number(myStatRow?.totalSeconds) || 0) + myPendingSec,
      isListening: listenStatsSvc.isUserListeningNow(uid, market.serverNow),
      baseRatePerMin: BASE_RATE_PER_MIN,
      streakMultiplier: streakMultiplier(myStreak),
      sharedBonusPct: Math.round((SHARED_ROOM_BONUS - 1) * 100),
      ratePerMinute: ratePerMinute({ currentStreak: myStreak, room }),
      currentStreak: myStreak,
      rank: myRank,
      rivalAbove,
      activeListenersCount: entries.filter((entry) => entry.isListening).length,
    },
    holdings: myHoldings,
    leaderboard: ranked.slice(0, max),
  };
}

/** Additive schema guard for deployments where migrations have not run yet. */
async function ensureMarketSchema(sequelize) {
  try {
    await Wallet.sync();
    await Holding.sync();
  } catch (err) {
    console.warn('[PrivateMedia] Market schema warning (non-fatal):', err.message);
  }
}

module.exports = {
  BASE_RATE_PER_MIN,
  REWARD_UNIT_SECONDS,
  SHARED_ROOM_BONUS,
  BUCKET_MS,
  MARKET_ITEMS,
  MarketError,
  streakMultiplier,
  ratePerMinute,
  getMarketSnapshot,
  creditListeningReward,
  executeTrade,
  getMarketState,
  ensureMarketSchema,
};
