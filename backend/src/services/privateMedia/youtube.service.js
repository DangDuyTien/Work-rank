'use strict';

/**
 * PRIVATE MEDIA — YOUTUBE LOOKUP
 *
 * Policy boundaries (non-negotiable):
 *  - Playback uses the OFFICIAL YouTube IFrame Player API in the browser.
 *  - No audio extraction, no download, no ad bypass, no stream proxying.
 *  - Search uses the official YouTube Data API v3 and requires YOUTUBE_API_KEY.
 *  - Loading a specific video also works WITHOUT a key through YouTube's public
 *    oEmbed metadata endpoint, so the player is usable before a key is issued.
 */

const env = require('../../config/env');

const SEARCH_CACHE_TTL_MS = 60_000;
const RELATED_CACHE_TTL_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 7000;
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const searchCache = new Map();
const relatedCache = new Map();

class YouTubeUnavailableError extends Error {
  constructor(code, message, status = 503) {
    super(message);
    this.name = 'YouTubeUnavailableError';
    this.code = code;
    this.status = status;
  }
}

function apiKey() {
  return String(env.privateMedia?.youtubeApiKey || '').trim();
}

function hasApiKey() {
  return apiKey().length > 0;
}

/** Accepts a bare id, youtu.be link, watch link, shorts/embed/live link. */
function parseVideoId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (VIDEO_ID_PATTERN.test(raw)) return raw;

  let url;
  try {
    url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (!['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) {
    return null;
  }

  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    return id && VIDEO_ID_PATTERN.test(id) ? id : null;
  }

  const v = url.searchParams.get('v');
  if (v && VIDEO_ID_PATTERN.test(v)) return v;

  const match = url.pathname.match(/\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/);
  return match ? match[1] : null;
}

function parseIsoDuration(value) {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(value || ''));
  if (!match) return null;
  const [, d, h, m, s] = match;
  const total = (Number(d) || 0) * 86400 + (Number(h) || 0) * 3600 + (Number(m) || 0) * 60 + (Number(s) || 0);
  return total > 0 ? total : null;
}

/**
 * YouTube Data API returns HTML-escaped snippets ("90&#39;s Chill", "&quot;…&quot;").
 * Rendering them raw leaks entities into the UI, so decode once at the boundary.
 * `&amp;` must be replaced last to avoid double-decoding "&amp;#39;".
 */
function decodeHtmlEntities(value) {
  if (value == null) return value;
  return String(value)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

async function fetchJson(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new YouTubeUnavailableError(
      response.status === 403 ? 'YOUTUBE_QUOTA_OR_KEY_REJECTED' : 'YOUTUBE_REQUEST_FAILED',
      `YouTube trả về ${response.status}${text ? `: ${text.slice(0, 160)}` : ''}`,
      response.status === 403 ? 429 : 502,
    );
  }
  return response.json();
}

/** Keyless metadata for a single video (title, channel, thumbnail). */
async function resolveViaOEmbed(videoId) {
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
  const data = await fetchJson(url);
  return {
    videoId,
    title: data.title || null,
    channelTitle: data.author_name || null,
    thumbnailUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationSeconds: null,
    source: 'oembed',
  };
}

async function resolveViaDataApi(videoId) {
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'snippet,contentDetails');
  url.searchParams.set('id', videoId);
  url.searchParams.set('key', apiKey());

  const data = await fetchJson(url.toString());
  const item = data.items?.[0];
  if (!item) throw new YouTubeUnavailableError('VIDEO_NOT_FOUND', 'Không tìm thấy video này', 404);

  return {
    videoId,
    title: decodeHtmlEntities(item.snippet?.title)?.trim() || null,
    channelTitle: decodeHtmlEntities(item.snippet?.channelTitle)?.trim() || null,
    thumbnailUrl: item.snippet?.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationSeconds: parseIsoDuration(item.contentDetails?.duration),
    source: 'data-api',
  };
}

/**
 * Resolve a URL/id into playable metadata. Uses the Data API when available and
 * falls back to oEmbed so the player works with zero credentials.
 */
async function resolveVideo(input) {
  const videoId = parseVideoId(input);
  if (!videoId) {
    throw new YouTubeUnavailableError('INVALID_VIDEO', 'Link hoặc mã video YouTube không hợp lệ', 400);
  }

  if (hasApiKey()) {
    try {
      return await resolveViaDataApi(videoId);
    } catch (error) {
      if (error.code === 'VIDEO_NOT_FOUND') throw error;
      // Quota/key problems should not block a plain "paste a link" flow.
    }
  }

  try {
    return await resolveViaOEmbed(videoId);
  } catch (error) {
    throw new YouTubeUnavailableError(
      'VIDEO_UNRESOLVED',
      'Không đọc được thông tin video. Kiểm tra lại link hoặc cấu hình YOUTUBE_API_KEY.',
      502,
    );
  }
}

/**
 * Official Data API search. Requires YOUTUBE_API_KEY — no scraping fallback.
 */
async function search({ query, limit = 12 }) {
  const term = String(query || '').trim();
  if (term.length < 2) {
    throw new YouTubeUnavailableError('INVALID_QUERY', 'Nhập ít nhất 2 ký tự để tìm video', 400);
  }

  if (!hasApiKey()) {
    throw new YouTubeUnavailableError(
      'YOUTUBE_SEARCH_UNAVAILABLE',
      'Chưa cấu hình YOUTUBE_API_KEY nên không tìm kiếm được. Bạn vẫn có thể dán link YouTube để phát.',
      503,
    );
  }

  const cacheKey = `${term.toLowerCase()}|${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) return cached.value;

  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
  searchUrl.searchParams.set('part', 'snippet');
  searchUrl.searchParams.set('type', 'video');
  searchUrl.searchParams.set('maxResults', String(Math.min(Math.max(Number(limit) || 12, 1), 25)));
  searchUrl.searchParams.set('q', term);
  searchUrl.searchParams.set('key', apiKey());

  const searchData = await fetchJson(searchUrl.toString());
  const items = Array.isArray(searchData.items) ? searchData.items : [];
  const ids = items.map((item) => item.id?.videoId).filter(Boolean);

  let durations = new Map();
  if (ids.length) {
    try {
      const detailUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      detailUrl.searchParams.set('part', 'contentDetails');
      detailUrl.searchParams.set('id', ids.join(','));
      detailUrl.searchParams.set('key', apiKey());
      const detail = await fetchJson(detailUrl.toString());
      durations = new Map((detail.items || []).map((item) => [item.id, parseIsoDuration(item.contentDetails?.duration)]));
    } catch {
      // Durations are cosmetic; a failed detail call must not kill the results.
    }
  }

  const value = {
    query: term,
    items: items.map((item) => {
      const videoId = item.id?.videoId;
      if (!videoId) return null;
      return {
        videoId,
        title: decodeHtmlEntities(item.snippet?.title)?.trim() || null,
        channelTitle: decodeHtmlEntities(item.snippet?.channelTitle)?.trim() || null,
        thumbnailUrl: item.snippet?.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        durationSeconds: durations.get(videoId) ?? null,
        publishedAt: item.snippet?.publishedAt || null,
      };
    }).filter(Boolean),
  };

  searchCache.set(cacheKey, { value, at: Date.now() });
  if (searchCache.size > 50) {
    const oldest = [...searchCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) searchCache.delete(oldest[0]);
  }

  return value;
}

function normalizeTitleForDedup(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(official|music|video|mv|lyrics?|lyric|audio|live|full|hd|4k|vietsub|karaoke|remix|cover|remastered|ft|feat)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanQueryText(value) {
  return String(value || '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(official|music|video|mv|lyrics?|lyric|audio|full\s*hd|hd|4k|vietsub|m\/v)\b/gi, ' ')
    .replace(/[|•·–—]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Build a YouTube Data API v3 search query for "Up Next" suggestions.
 * YouTube removed `relatedToVideoId` in Aug 2023, so we derive targeted
 * queries from the video's snippet/tags/channel instead of scraping.
 */
function buildRelatedQuery({ title, channelTitle, tags = [], categoryId = null } = {}) {
  const cleanedTitle = cleanQueryText(title);
  const cleanedChannel = cleanQueryText(channelTitle).replace(/\s*-\s*topic$/i, '').trim();
  const isMusic = String(categoryId || '') === '10';

  if (isMusic) {
    // Prefer artist/channel + a short topic hint rather than the exact song title
    // so results aren't dominated by re-uploads of the same track.
    const artistPart = cleanedTitle.includes('-')
      ? cleanedTitle.split('-')[0].trim()
      : cleanedChannel;
    const base = artistPart && artistPart.length >= 2 ? artistPart : cleanedChannel;
    if (base) {
      const hint = tags
        .map(cleanQueryText)
        .find((tag) => tag.length >= 3 && tag.length <= 40 && !tag.toLowerCase().includes(base.toLowerCase()));
      return (hint ? `${base} ${hint}` : base).trim().slice(0, 100);
    }
  }

  const goodTags = (Array.isArray(tags) ? tags : [])
    .map(cleanQueryText)
    .filter((tag) => tag.length >= 3 && tag.length <= 40)
    .slice(0, 2);

  if (cleanedChannel && goodTags.length) {
    return `${cleanedChannel} ${goodTags[0]}`.trim().slice(0, 100);
  }

  const words = cleanedTitle.split(' ').filter((word) => word.length >= 2).slice(0, 5);
  if (cleanedChannel && words.length) {
    return `${cleanedChannel} ${words.slice(0, 3).join(' ')}`.trim().slice(0, 100);
  }
  return (words.join(' ') || cleanedChannel || cleanedTitle).slice(0, 100);
}

/**
 * Fetch suggested/related embeddable videos via the official Data API v3.
 * Results are cached per source videoId so the UI preview and auto-advance
 * share one quota charge.
 */
async function getRelatedVideos({ videoId, title = null, channelTitle = null, excludeIds = [], limit = 8 } = {}) {
  const id = parseVideoId(videoId);
  if (!id) {
    return { videoId: null, items: [], available: hasApiKey(), reason: 'INVALID_VIDEO' };
  }
  if (!hasApiKey()) {
    return { videoId: id, items: [], available: false, reason: 'YOUTUBE_API_KEY_MISSING' };
  }

  const max = Math.min(Math.max(Number(limit) || 8, 1), 20);
  const excluded = new Set([id, ...(Array.isArray(excludeIds) ? excludeIds : []).map((v) => String(v || '').trim()).filter(Boolean)]);

  let cached = relatedCache.get(id);
  if (!cached || Date.now() - cached.at >= RELATED_CACHE_TTL_MS) {
    let meta = { title, channelTitle, tags: [], categoryId: null };
    try {
      const metaUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      metaUrl.searchParams.set('part', 'snippet');
      metaUrl.searchParams.set('id', id);
      metaUrl.searchParams.set('key', apiKey());
      const metaData = await fetchJson(metaUrl.toString());
      const snippet = metaData.items?.[0]?.snippet;
      if (snippet) {
        meta = {
          title: decodeHtmlEntities(snippet.title)?.trim() || title,
          channelTitle: decodeHtmlEntities(snippet.channelTitle)?.trim() || channelTitle,
          tags: Array.isArray(snippet.tags) ? snippet.tags : [],
          categoryId: snippet.categoryId || null,
        };
      }
    } catch {
      // Fall back to whatever title/channel the session already holds.
    }

    const q = buildRelatedQuery(meta);
    if (!q) {
      return { videoId: id, items: [], available: true, reason: 'NO_QUERY' };
    }

    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('type', 'video');
    searchUrl.searchParams.set('videoEmbeddable', 'true');
    searchUrl.searchParams.set('maxResults', '25');
    searchUrl.searchParams.set('q', q);
    if (String(meta.categoryId || '') === '10') {
      searchUrl.searchParams.set('videoCategoryId', '10');
    }
    searchUrl.searchParams.set('key', apiKey());

    const searchData = await fetchJson(searchUrl.toString());
    const rawItems = Array.isArray(searchData.items) ? searchData.items : [];
    const candidateIds = rawItems.map((item) => item.id?.videoId).filter((cid) => cid && cid !== id);

    const details = new Map();
    if (candidateIds.length) {
      try {
        const detailUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
        detailUrl.searchParams.set('part', 'contentDetails,status,snippet');
        detailUrl.searchParams.set('id', [...new Set(candidateIds)].slice(0, 50).join(','));
        detailUrl.searchParams.set('key', apiKey());
        const detailData = await fetchJson(detailUrl.toString());
        (detailData.items || []).forEach((item) => details.set(item.id, item));
      } catch {
        // If the detail lookup fails, we still return the embeddable search hits.
      }
    }

    const sourceDedup = normalizeTitleForDedup(meta.title);
    const seenDedup = new Set(sourceDedup ? [sourceDedup] : []);
    const seenIds = new Set([id]);
    const pool = [];
    const shortPool = [];

    for (const entry of rawItems) {
      const cid = entry.id?.videoId;
      if (!cid || seenIds.has(cid)) continue;
      seenIds.add(cid);

      const detail = details.get(cid);
      if (detail) {
        if (detail.status?.privacyStatus && detail.status.privacyStatus !== 'public') continue;
        if (detail.status?.embeddable === false) continue;
      }

      const itemTitle = decodeHtmlEntities(detail?.snippet?.title || entry.snippet?.title)?.trim() || null;
      const dedupKey = normalizeTitleForDedup(itemTitle);
      if (dedupKey && seenDedup.has(dedupKey)) continue;
      if (dedupKey) seenDedup.add(dedupKey);

      const durationSeconds = parseIsoDuration(detail?.contentDetails?.duration) ?? null;
      const candidate = {
        videoId: cid,
        title: itemTitle,
        channelTitle: decodeHtmlEntities(detail?.snippet?.channelTitle || entry.snippet?.channelTitle)?.trim() || null,
        thumbnailUrl: entry.snippet?.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${cid}/hqdefault.jpg`,
        durationSeconds,
        source: 'related',
      };

      // Prefer regular-length videos over Shorts when building Up Next.
      if (durationSeconds && durationSeconds < 60) shortPool.push(candidate);
      else pool.push(candidate);
    }

    const items = pool.length >= 3 ? pool : [...pool, ...shortPool];
    cached = { at: Date.now(), videoId: id, query: q, items };
    relatedCache.set(id, cached);
    if (relatedCache.size > 60) {
      const oldest = [...relatedCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) relatedCache.delete(oldest[0]);
    }
  }

  const filtered = cached.items.filter((item) => !excluded.has(item.videoId)).slice(0, max);
  return {
    videoId: id,
    query: cached.query,
    items: filtered,
    available: true,
    reason: null,
  };
}

function capabilities() {
  return {
    search: hasApiKey(),
    resolve: true,
    related: hasApiKey(),
    // Never leak the key itself — only whether it is configured.
    reason: hasApiKey() ? null : 'YOUTUBE_API_KEY_MISSING',
  };
}

/**
 * Accepts a playlist URL (list=…), a raw playlist id (PL/UU/OL/FL…) or a
 * watch URL that carries a list parameter.
 */
function parsePlaylistId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^(PL|UU|OL|FL|LL|RD)[A-Za-z0-9_-]{10,}$/.test(raw)) return raw;

  let url;
  try {
    url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (!['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) return null;
  const list = url.searchParams.get('list');
  return list && /^[A-Za-z0-9_-]{10,}$/.test(list) ? list : null;
}

/**
 * Read a whole playlist through the official Data API, following
 * `nextPageToken` so a 200-item list is never truncated to the first page.
 * Every item is checked for public + embeddable before it is offered for import.
 */
async function fetchPlaylist({ playlistId, maxItems = 5000 } = {}) {
  if (!hasApiKey()) {
    throw new YouTubeUnavailableError('YOUTUBE_SEARCH_UNAVAILABLE', 'Chưa cấu hình YOUTUBE_API_KEY nên không nhập được playlist.', 503);
  }
  const id = parsePlaylistId(playlistId);
  if (!id) throw new YouTubeUnavailableError('INVALID_PLAYLIST', 'Link hoặc mã playlist YouTube không hợp lệ', 400);

  const metaUrl = new URL('https://www.googleapis.com/youtube/v3/playlists');
  metaUrl.searchParams.set('part', 'snippet,contentDetails');
  metaUrl.searchParams.set('id', id);
  metaUrl.searchParams.set('key', apiKey());
  const meta = await fetchJson(metaUrl.toString());
  const info = meta.items?.[0];
  if (!info) throw new YouTubeUnavailableError('PLAYLIST_NOT_FOUND', 'Không tìm thấy playlist này', 404);

  const rows = [];
  let pageToken = '';
  do {
    const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    url.searchParams.set('part', 'snippet,contentDetails');
    url.searchParams.set('playlistId', id);
    url.searchParams.set('maxResults', '50');
    url.searchParams.set('key', apiKey());
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const data = await fetchJson(url.toString());
    for (const entry of data.items || []) {
      const title = decodeHtmlEntities(entry.snippet?.title)?.trim() || '';
      if (!title || /^(Private video|Deleted video)$/i.test(title)) continue;
      const videoId = entry.contentDetails?.videoId || entry.snippet?.resourceId?.videoId;
      if (!videoId) continue;
      rows.push({ videoId, title, position: rows.length });
      if (rows.length >= maxItems) break;
    }
    pageToken = rows.length >= maxItems ? '' : (data.nextPageToken || '');
  } while (pageToken);

  const details = new Map();
  const ids = [...new Set(rows.map((row) => row.videoId))];
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const url = new URL('https://www.googleapis.com/youtube/v3/videos');
      url.searchParams.set('part', 'status,contentDetails,snippet');
      url.searchParams.set('id', ids.slice(i, i + 50).join(','));
      url.searchParams.set('key', apiKey());
      const data = await fetchJson(url.toString());
      (data.items || []).forEach((item) => details.set(item.id, item));
    } catch {
      // Availability is advisory on import: the row is kept and flagged instead
      // of silently dropping the user's content.
    }
  }

  const items = rows.map((row) => {
    const detail = details.get(row.videoId);
    const reason = !detail ? null
      : detail.status?.privacyStatus !== 'public' ? 'NOT_PUBLIC'
        : detail.status?.embeddable !== true ? 'NOT_EMBEDDABLE' : null;
    return {
      videoId: row.videoId,
      title: row.title,
      channelTitle: decodeHtmlEntities(detail?.snippet?.channelTitle)?.trim() || null,
      thumbnailUrl: `https://i.ytimg.com/vi/${row.videoId}/mqdefault.jpg`,
      durationSeconds: parseIsoDuration(detail?.contentDetails?.duration) || null,
      position: row.position,
      available: !reason,
      unavailableReason: reason,
    };
  });

  return {
    playlistId: id,
    title: decodeHtmlEntities(info.snippet?.title)?.trim() || 'Playlist YouTube',
    channelTitle: decodeHtmlEntities(info.snippet?.channelTitle)?.trim() || null,
    coverUrl: items.find((item) => item.available)?.thumbnailUrl || null,
    declaredCount: Number(info.contentDetails?.itemCount) || items.length,
    items,
    skipped: Math.max(0, (Number(info.contentDetails?.itemCount) || items.length) - items.length),
  };
}


module.exports = {
  YouTubeUnavailableError,
  hasApiKey,
  parseVideoId,
  parseIsoDuration,
  decodeHtmlEntities,
  normalizeTitleForDedup,
  buildRelatedQuery,
  resolveVideo,
  search,
  getRelatedVideos,
  capabilities,
  parsePlaylistId,
  fetchPlaylist,
};
