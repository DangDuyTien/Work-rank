import api from './api';

/**
 * PRIVATE MEDIA API CLIENT
 *
 * Every call here is authorized server-side. This module holds no permission
 * logic of its own: a 404 means "you cannot see this", and the UI treats it as
 * "capability not available" rather than rendering an error.
 */

const BASE = '/api/private-media';

// Which playback session this tab talks to. 'private' is the default: every
// account has its own. 'shared' joins the one listening room everybody shares.
let roomMode = 'private';

/** Called by the page when the owner switches between private and the room. */
export function setPrivateMediaRoom(mode) {
  roomMode = mode === 'shared' ? 'shared' : 'private';
  return roomMode;
}

export function getPrivateMediaRoom() {
  return roomMode;
}

// Attach the room to every private-media request; other modules are untouched.
api.interceptors.request.use((config) => {
  if (typeof config.url === 'string' && config.url.startsWith(BASE)) {
    config.headers = config.headers || {};
    config.headers['X-PM-Room'] = roomMode;
  }
  return config;
});

function isConcealed(error) {
  return error?.response?.status === 404;
}

function messageFrom(error, fallback) {
  return error?.response?.data?.message || error?.message || fallback;
}

function codeFrom(error) {
  return error?.response?.data?.code || 'ERROR';
}

export const privateMediaApi = {
  /** Capability probe. Returns { entitled:false } when the caller has no access. */
  async getAccess() {
    try {
      const res = await api.get(`${BASE}/access`);
      return res.data;
    } catch (error) {
      if (isConcealed(error)) return { entitled: false };
      throw error;
    }
  },

  async getStatus() {
    const res = await api.get(`${BASE}/status`);
    return res.data;
  },

  async getSession() {
    const res = await api.get(`${BASE}/session`);
    return res.data;
  },

  /**
   * Persist the exact playhead as the tab is closing/reloading. Uses `fetch`
   * with `keepalive: true` so the browser delivers it during page teardown.
   */
  checkpointSession({ currentQueueItemId, revision, position }) {
    if (!currentQueueItemId || typeof window === 'undefined' || typeof fetch !== 'function') return;
    const token = (() => { try { return localStorage.getItem('token'); } catch { return null; } })();
    if (!token) return;
    const baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) || '';
    try {
      fetch(`${baseUrl}${BASE}/session/checkpoint`, {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-PM-Room': roomMode,
        },
        body: JSON.stringify({
          currentQueueItemId,
          revision,
          position: Math.max(0, Number(position) || 0),
        }),
      }).catch(() => {});
    } catch { /* teardown best-effort */ }
  },

  async sendCommand({ commandId, action, payload }) {
    const res = await api.post(`${BASE}/commands`, { commandId, action, payload });
    return res.data;
  },

  async searchYouTube(query, limit = 12) {
    const res = await api.get(`${BASE}/youtube/search`, { params: { q: query, limit } });
    return res.data;
  },

  async resolveYouTube(input) {
    const res = await api.post(`${BASE}/youtube/resolve`, { input });
    return res.data;
  },

  async getRelatedYouTube({ videoId, limit = 6 } = {}) {
    const res = await api.get(`${BASE}/youtube/related`, {
      params: { ...(videoId ? { videoId } : {}), limit },
    });
    return res.data;
  },

  /** Recently loaded videos — works without a YouTube API key. */
  async getRecent(limit = 12) {
    const res = await api.get(`${BASE}/recent`, { params: { limit } });
    return res.data;
  },

  async listGrants() {
    const res = await api.get(`${BASE}/grants`);
    return res.data;
  },

  async createGrant(payload) {
    const res = await api.post(`${BASE}/grants`, payload);
    return res.data;
  },

  async revokeGrant(userId) {
    const res = await api.delete(`${BASE}/grants/${userId}`);
    return res.data;
  },

  async searchUsers(query) {
    const res = await api.get(`${BASE}/users/search`, { params: { q: query } });
    return res.data;
  },

  async getTelegram() {
    const res = await api.get(`${BASE}/telegram`);
    return res.data;
  },

  async createTelegramCode() {
    const res = await api.post(`${BASE}/telegram/code`, {});
    return res.data;
  },

  async unbindTelegram() {
    const res = await api.delete(`${BASE}/telegram`);
    return res.data;
  },

  async listDevices() {
    const res = await api.get(`${BASE}/devices`);
    return res.data;
  },

  async createDeviceCode(label) {
    const res = await api.post(`${BASE}/devices/code`, { label });
    return res.data;
  },

  async revokeDevice(id) {
    const res = await api.delete(`${BASE}/devices/${id}`);
    return res.data;
  },

  async listAudit(limit = 40) {
    const res = await api.get(`${BASE}/audit`, { params: { limit } });
    return res.data;
  },

  // ── Playlists ────────────────────────────────────────────────────────────
  async listPlaylists() {
    const res = await api.get(`${BASE}/playlists`);
    return res.data;
  },

  async getPlaylist(playlistId) {
    const res = await api.get(`${BASE}/playlists/${playlistId}`);
    return res.data;
  },

  async createPlaylist(payload) {
    const res = await api.post(`${BASE}/playlists`, payload);
    return res.data;
  },

  async updatePlaylist(playlistId, patch) {
    const res = await api.patch(`${BASE}/playlists/${playlistId}`, patch);
    return res.data;
  },

  async deletePlaylist(playlistId) {
    const res = await api.delete(`${BASE}/playlists/${playlistId}`);
    return res.data;
  },

  async addPlaylistItems(playlistId, items) {
    const res = await api.post(`${BASE}/playlists/${playlistId}/items`, { items });
    return res.data;
  },

  async removePlaylistItem(playlistId, itemId) {
    const res = await api.delete(`${BASE}/playlists/${playlistId}/items/${itemId}`);
    return res.data;
  },

  async reorderPlaylistItems(playlistId, itemIds) {
    const res = await api.patch(`${BASE}/playlists/${playlistId}/items`, { itemIds });
    return res.data;
  },

  async importPlaylist(payload) {
    const res = await api.post(`${BASE}/playlists/import`, payload);
    return res.data;
  },

  // ── Shared listening chat ────────────────────────────────────────────────
  /** Listening streak & duration leaderboard. */
  async getListenStats({ scope = 'all', limit = 20 } = {}) {
    const res = await api.get(`${BASE}/stats`, { params: { scope, limit }, dedupe: false });
    return res.data;
  },

  /** Chợ Công Sở live prices, wallet, holdings and wealth leaderboard. */
  async getMarket({ limit = 15 } = {}) {
    const res = await api.get(`${BASE}/market`, { params: { limit }, dedupe: false });
    return res.data;
  },

  async tradeMarket({ itemKey, side, quantity }) {
    const res = await api.post(`${BASE}/market/trade`, { itemKey, side, quantity });
    return res.data;
  },

  async listChat({ limit = 30, before = null, after = null } = {}) {
    const res = await api.get(`${BASE}/chat`, {
      params: { limit, ...(before ? { before } : {}), ...(after ? { after } : {}) },
    });
    return res.data;
  },

  /** Server-side unread truth (survives refresh, reconnect and other devices). */
  async getChatUnread() {
    const res = await api.get(`${BASE}/chat/unread`);
    return res.data;
  },

  async markChatRead(messageId = null) {
    const res = await api.post(`${BASE}/chat/read`, messageId ? { messageId } : {});
    return res.data;
  },

  async sendChat({ content, clientMessageId }) {
    const res = await api.post(`${BASE}/chat`, { content, clientMessageId });
    return res.data;
  },
};

export { isConcealed, messageFrom, codeFrom, BASE as PRIVATE_MEDIA_BASE };
