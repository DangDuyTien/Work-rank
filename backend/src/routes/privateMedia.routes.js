'use strict';

/**
 * PRIVATE MEDIA ROUTES
 *
 * Mounted at /api/private-media. The module is intentionally small and fully
 * self-contained: adding it (or deleting it) never touches another feature.
 *
 * Authorization order:
 *   /device/commands  -> device token (Mac helper hotkey path)
 *   everything else   -> Work Rank JWT + requirePrivateMedia(permission)
 *
 * Unauthorized callers receive 404, not 403: the capability is concealed.
 */

const express = require('express');
const controller = require('../controllers/privateMedia.controller');
const { auth } = require('../middlewares/auth.middleware');
const {
  requirePrivateMedia,
  privateMediaPairingLimiter,
  privateMediaCommandLimiter,
  privateMediaChatLimiter,
} = require('../middlewares/privateMedia.middleware');
const asyncHandler = require('../utils/asyncHandler');

const router = express.Router();

// ── Device hotkey path (no user session; scoped device token) ───────────────
router.post('/device/commands', privateMediaCommandLimiter, asyncHandler(controller.deviceCommand));

// Mac helper exchanges a one-time pairing code for a device token.
router.post('/devices/pair', privateMediaPairingLimiter, asyncHandler(controller.pairDevice));

// ── Everything below requires an authenticated Work Rank session ────────────
router.use(auth);

router.get('/access', requirePrivateMedia('view'), asyncHandler(controller.getAccess));
router.get('/status', requirePrivateMedia('view'), asyncHandler(controller.getStatus));
router.get('/session', requirePrivateMedia('view'), asyncHandler(controller.getSessionState));
router.post('/session/checkpoint', requirePrivateMedia('view'), privateMediaCommandLimiter, asyncHandler(controller.checkpointSession));

// Player control
router.post('/commands', requirePrivateMedia('view'), privateMediaCommandLimiter, asyncHandler(controller.issueCommand));
router.get('/commands/recent', requirePrivateMedia('view'), asyncHandler(controller.recentCommands));
router.get('/recent', requirePrivateMedia('view'), asyncHandler(controller.recentVideos));

// YouTube lookup (official Data API; link resolution works without a key)
router.get('/youtube/search', requirePrivateMedia('view'), asyncHandler(controller.searchYouTube));
router.get('/youtube/related', requirePrivateMedia('view'), asyncHandler(controller.relatedYouTube));
router.post('/youtube/resolve', requirePrivateMedia('view'), asyncHandler(controller.resolveYouTube));

// ── Playlists (curated catalog + user libraries) ────────────────────────────
// Reading is open to any entitled account; writes are owner-only inside the
// service and never depend on a role.
router.get('/playlists', requirePrivateMedia('view'), asyncHandler(controller.listPlaylists));
router.post('/playlists', requirePrivateMedia('view'), asyncHandler(controller.createPlaylist));
router.post('/playlists/import', requirePrivateMedia('view'), privateMediaCommandLimiter, asyncHandler(controller.importPlaylist));
router.get('/playlists/:id', requirePrivateMedia('view'), asyncHandler(controller.getPlaylist));
router.patch('/playlists/:id', requirePrivateMedia('view'), asyncHandler(controller.updatePlaylist));
router.delete('/playlists/:id', requirePrivateMedia('view'), asyncHandler(controller.deletePlaylist));
router.post('/playlists/:id/items', requirePrivateMedia('view'), asyncHandler(controller.addPlaylistItems));
router.patch('/playlists/:id/items', requirePrivateMedia('view'), asyncHandler(controller.reorderPlaylistItems));
router.delete('/playlists/:id/items/:itemId', requirePrivateMedia('view'), asyncHandler(controller.removePlaylistItem));

// ── System-wide chat ("Chat chung") ────────────────────────────────────────
// The same feed in Nghe riêng and Nghe chung. No room parameter exists.
router.get('/chat', requirePrivateMedia('view'), asyncHandler(controller.listChat));
router.get('/chat/unread', requirePrivateMedia('view'), asyncHandler(controller.getChatUnread));
router.post('/chat/read', requirePrivateMedia('view'), asyncHandler(controller.markChatRead));
router.post('/chat', requirePrivateMedia('view'), privateMediaChatLimiter, asyncHandler(controller.sendChat));

// Who is in the shared listening room (deduplicated by account).
router.get('/participants', requirePrivateMedia('view'), asyncHandler(controller.getParticipants));

// Listening streak & duration leaderboard.
router.get('/stats', requirePrivateMedia('view'), asyncHandler(controller.getListenStats));

// Chợ Công Sở — office goods trading game funded by verified listening time.
router.get('/market', requirePrivateMedia('view'), asyncHandler(controller.getMarket));
router.post('/market/trade', requirePrivateMedia('view'), privateMediaCommandLimiter, asyncHandler(controller.tradeMarket));

// Access management — owner only, no delegation of this permission
router.get('/grants', requirePrivateMedia('manage_access'), asyncHandler(controller.listGrants));
router.post('/grants', requirePrivateMedia('manage_access'), asyncHandler(controller.createGrant));
router.delete('/grants/:userId', requirePrivateMedia('manage_access'), asyncHandler(controller.revokeGrant));
router.get('/users/search', requirePrivateMedia('manage_access'), asyncHandler(controller.searchUsers));

// Telegram binding
router.get('/telegram', requirePrivateMedia('view'), asyncHandler(controller.getTelegram));
router.post('/telegram/code', requirePrivateMedia('telegram'), privateMediaPairingLimiter, asyncHandler(controller.createTelegramCode));
router.delete('/telegram', requirePrivateMedia('telegram'), asyncHandler(controller.unbindTelegram));

// Mac helper devices
router.get('/devices', requirePrivateMedia('hotkey'), asyncHandler(controller.listDevices));
router.post('/devices/code', requirePrivateMedia('hotkey'), privateMediaPairingLimiter, asyncHandler(controller.createDeviceCode));
router.delete('/devices/:id', requirePrivateMedia('hotkey'), asyncHandler(controller.revokeDevice));

// Audit — owner only
router.get('/audit', requirePrivateMedia('manage_access'), asyncHandler(controller.listAudit));

module.exports = router;
