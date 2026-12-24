import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, Bookmark, Cast, Check, Copy, Keyboard, Link2, ListPlus, Loader2,
  MonitorPlay, MonitorSmartphone, PictureInPicture2, Play, Radio,
  RefreshCw, Search, Send, ShieldCheck, SkipForward, Sparkles, Trash2, UserPlus, Wallet, X,
} from 'lucide-react';
import {
  PageShell, PageHeader, Card, Button, Notice, AnimatedModal, AnimatedCollapse,
  AnimatedNumber, SegmentedControl, Skeleton, AnimatedList, AnimatedListItem,
} from '../components/ui';
import MiniPlayer, { MediaControls, PIP_WIDTH, PIP_HEIGHT } from '../components/privateMedia/MiniPlayer';
import SeekBar from '../components/privateMedia/SeekBar';
import VolumeBar from '../components/privateMedia/VolumeBar';
import ChatPanel from '../components/privateMedia/ChatPanel';
import ListeningRoom from '../components/privateMedia/ListeningRoom';
import ListeningStats from '../components/privateMedia/ListeningStats';
import OfficeMarket from '../components/privateMedia/OfficeMarket';
import PlaylistPanel from '../components/privateMedia/PlaylistPanel';
import { formatTime } from '../components/privateMedia/mediaTime';
import useMediaClock from '../hooks/useMediaClock';
import usePrivateMediaEconomy, { formatVndCompact } from '../hooks/usePrivateMediaEconomy';
import { usePrivateMedia } from '../context/PrivateMediaContext';
import { privateMediaApi, codeFrom, messageFrom } from '../services/privateMediaApi';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/UiContext';
import './privateMedia.css';

/**
 * PRIVATE MEDIA — page
 *
 * This page no longer owns the player, the socket or the session. They live in
 * `PrivateMediaProvider` at the app shell, so leaving the page cannot stop the
 * music. Here we only reserve the slot the player docks into and render the
 * controls, chat and playlist library around it.
 */

const MINI_THEME_KEY = 'workrank:private-media:mini-theme';
const COMPACT_QUERY = '(max-width: 900px)';

// The player and draft inputs stay mounted when moving between compact views.
function useCompactLayout() {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.matchMedia(COMPACT_QUERY).matches);
  useEffect(() => {
    const media = window.matchMedia(COMPACT_QUERY);
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return compact;
}


function looksLikeYouTubeInput(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return true;
  return /(youtube\.com|youtu\.be)/i.test(raw);
}

function relativeTime(value) {
  if (!value) return '';
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.floor(hours / 24)} ngày trước`;
}

const AUDIT_LABEL = {
  GRANT_ACCESS: 'Cấp quyền',
  REVOKE_ACCESS: 'Thu hồi quyền',
  ACCESS_DENIED: 'Từ chối truy cập',
  TELEGRAM_BOUND: 'Liên kết Telegram',
  TELEGRAM_UNBOUND: 'Hủy liên kết Telegram',
  DEVICE_PAIRED: 'Ghép nối thiết bị',
  DEVICE_REVOKED: 'Thu hồi thiết bị',
  VIDEO_SELECTED: 'Chọn video',
  PLAY: 'Phát',
  PAUSE: 'Tạm dừng',
  TOGGLE_PLAY_PAUSE: 'Đảo phát/tạm dừng',
  STOP: 'Dừng',
  NEXT: 'Video tiếp theo',
  PREVIOUS: 'Video trước',
  SEEK: 'Tua',
  JOIN_LISTENING_SESSION: 'Vào nghe chung',
  LEAVE_LISTENING_SESSION: 'Rời nghe chung',
  QUEUE_ADD: 'Thêm bài vào hàng chờ',
  QUEUE_REMOVE: 'Xóa bài khỏi hàng chờ',
  QUEUE_REORDER: 'Sắp xếp hàng chờ',
  QUEUE_CLEAR: 'Xóa hàng chờ',
  AUTO_ADVANCE: 'Tự chuyển bài',
  PLAYLIST_PLAY: 'Phát danh sách',
  PLAYLIST_SHUFFLE: 'Phát ngẫu nhiên',
  PLAYLIST_QUEUE: 'Đưa danh sách vào hàng chờ',
  PLAYLIST_CREATE: 'Tạo danh sách phát',
  PLAYLIST_DELETE: 'Xóa danh sách phát',
  PLAYLIST_IMPORT: 'Nhập playlist',
  SET_AUTOPLAY: 'Tự phát gợi ý',
};

/**
 * The transport is its own component so the 1s clock only re-renders this bar,
 * never the page, the chat or the playlist library.
 */
function TransportBar({ canControl, activationNeeded, onActivate, nextTitle }) {
  const { session, seekTo, sendCommand, volume, busyAction } = usePrivateMedia();
  const currentTime = useMediaClock(session);
  const duration = Number(session?.durationSeconds) || Number(session?.video?.durationSeconds) || 0;
  const hasPrevious = Boolean(session?.hasPrevious);
  const hasNext = Boolean(
    session?.video && (
      (session.queue?.length || 0) > 0
      || session.playlist?.next
      || session.playlist?.repeat === 'all'
      || session.autoplayEnabled
    ),
  );

  return (
    <div className="pm-inline-bar">
      <SeekBar
        currentTime={currentTime}
        duration={duration}
        canControl={canControl}
        onSeek={seekTo}
      />
      <div className="pm-inline-bar__row">
        <div className="pm-inline-bar__transport">
          <MediaControls
            variant="inline"
            showVolume={false}
            showSeek
            showTrackNav
            showStop={false}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            nextTitle={nextTitle}
            busyAction={busyAction}
            session={session ? { ...session, currentTime } : null}
            canControl={canControl}
            onCommand={(action, payload) => (action === 'SEEK' ? seekTo(payload?.position) : sendCommand(action, payload))}
          />
          <VolumeBar volume={volume.volume} muted={volume.muted} onToggleMute={volume.toggleMute} onVolume={volume.setVolume} />
        </div>
        {session?.playlist?.total > 0 && (
          <span className="pm-inline-bar__state">
            {session.playlist.played}/{session.playlist.total}
          </span>
        )}
      </div>
      {activationNeeded && (
        <button type="button" className="pm-btn pm-btn--accent" onClick={onActivate}>
          <Play size={15} aria-hidden="true" /> Kích hoạt trình phát trên thiết bị này
        </button>
      )}
    </div>
  );
}

function ResultRow({ item, index, isCurrent, canControl, canQueue, busyAction, onPlay, onQueue, onSave, subMeta }) {
  const playBusy = busyAction === `load:${item.videoId}`;
  const queueBusy = busyAction === `queue:${item.videoId}`;
  const title = item.title || item.videoId;

  return (
    <li className={`pm-result pm-result--clean${isCurrent ? ' is-current' : ''}`}>
      <button
        type="button"
        className="pm-result__main"
        onClick={() => onPlay(item)}
        disabled={!canControl || playBusy}
        aria-label={`Phát ${title}`}
        title={canControl ? `Bấm để phát: ${title}` : title}
      >
        <span className="pm-result__index" aria-hidden="true">
          {playBusy
            ? <Loader2 size={13} className="pm-spin" />
            : isCurrent
              ? <Play size={12} />
              : (index + 1)}
        </span>
        <span className="pm-result__body">
          <strong>{title}</strong>
          <span>{subMeta}</span>
        </span>
      </button>

      <div className="pm-result__actions">
        <button
          type="button"
          className="pm-result__icon-btn"
          onClick={() => onQueue(item)}
          disabled={!canQueue || queueBusy}
          aria-label={`Thêm ${title} vào hàng chờ`}
          title="Thêm vào hàng chờ"
        >
          {queueBusy ? <Loader2 size={14} className="pm-spin" aria-hidden="true" /> : <ListPlus size={15} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="pm-result__icon-btn"
          onClick={() => onSave(item)}
          aria-label={`Lưu ${title} vào playlist`}
          title="Lưu vào playlist"
        >
          <Bookmark size={14} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

export default function PrivateMedia() {
  const { user } = useAuth();
  const pm = usePrivateMedia();
  const { session, status, accessLoading, permissions, playlists } = pm;
  const compact = useCompactLayout();
  const [mobileSection, setMobileSection] = useState('library');
  const [libraryTab, setLibraryTab] = useState('search');
  const [communityTab, setCommunityTab] = useState('chat');
  const [marketOpen, setMarketOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  const showLibraryCol = !compact || mobileSection === 'library';
  const showCommunityCol = !compact || mobileSection === 'community';
  const showSearchPane = showLibraryCol && libraryTab === 'search';
  const showQueuePane = showLibraryCol && libraryTab === 'queue';
  const showPlaylistsPane = showLibraryCol && libraryTab === 'playlists';
  const showChatPane = showCommunityCol && communityTab === 'chat';
  const showRoomPane = showCommunityCol && communityTab === 'room';
  const showRankPane = showCommunityCol && communityTab === 'rank';

  const economy = usePrivateMediaEconomy({ pollActive: marketOpen || showRankPane });

  const queuedCount = session?.queue?.length || 0;
  const roomPeople = pm.room?.participants?.length || 0;
  const nextTrack = session?.queue?.[0] || session?.playlist?.next;
  const autoplayEnabled = Boolean(session?.autoplayEnabled);
  const relatedAvailable = status ? Boolean(status.youtube?.related ?? status.youtube?.search) : true;
  const [suggestedNext, setSuggestedNext] = useState(null);
  const [suggestedLoading, setSuggestedLoading] = useState(false);

  // ── Search / paste link ──────────────────────────────────────────────────
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState(null);
  const [recentVideos, setRecentVideos] = useState([]);

  const searchAvailable = status ? Boolean(status.youtube?.search) : true;
  const currentVideoId = session?.video?.videoId || null;
  const canControl = permissions.control;
  const canQueue = permissions.queue;

  // Prefetch the next YouTube-suggested video only when autoplay is on and no
  // queue/playlist track is waiting — keeps API quota usage minimal and makes
  // the backend advance instantaneously from the shared cache.
  useEffect(() => {
    if (!autoplayEnabled || !currentVideoId || nextTrack || !relatedAvailable) {
      setSuggestedNext(null);
      setSuggestedLoading(false);
      return undefined;
    }
    let active = true;
    setSuggestedLoading(true);
    privateMediaApi.getRelatedYouTube({ videoId: currentVideoId, limit: 3 })
      .then((data) => {
        if (!active) return;
        setSuggestedNext(data?.items?.[0] || null);
      })
      .catch(() => {
        if (active) setSuggestedNext(null);
      })
      .finally(() => {
        if (active) setSuggestedLoading(false);
      });
    return () => { active = false; };
  }, [autoplayEnabled, currentVideoId, nextTrack, relatedAvailable, pm.roomMode]);

  const toggleAutoplay = useCallback(() => {
    if (!canControl || !relatedAvailable) return;
    pm.sendCommand('SET_AUTOPLAY', { enabled: !autoplayEnabled }, { busyKey: 'SET_AUTOPLAY' });
  }, [autoplayEnabled, canControl, pm, relatedAvailable]);

  // Ergonomic keyboard shortcuts while on the Media page (never hijacks typing).
  useEffect(() => {
    if (!pm.entitled) return undefined;
    const onKeyDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;

      const key = event.key;
      const lower = key.toLowerCase();

      if (lower === 'm') {
        event.preventDefault();
        pm.volume.toggleMute();
        return;
      }

      if (!canControl || !session?.video) return;

      if ((key === ' ' && tag !== 'BUTTON' && tag !== 'A') || lower === 'k') {
        event.preventDefault();
        pm.sendCommand('TOGGLE_PLAY_PAUSE');
      } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
        event.preventDefault();
        const delta = key === 'ArrowRight' ? 10 : -10;
        const duration = Number(session?.durationSeconds) || Number(session?.video?.durationSeconds) || 0;
        const elapsed = session.status === 'PLAYING'
          ? Math.max(0, (Date.now() - (session.receivedAt || Date.now())) / 1000)
          : 0;
        const nowPos = Number(session.currentTime || 0) + elapsed;
        const clamped = Math.max(0, duration > 0 ? Math.min(duration, nowPos + delta) : nowPos + delta);
        pm.seekTo(Math.round(clamped));
      } else if (event.shiftKey && lower === 'n') {
        const hasNext = Boolean(nextTrack || session?.playlist?.repeat === 'all' || autoplayEnabled);
        if (hasNext && pm.busyAction !== 'NEXT') {
          event.preventDefault();
          pm.sendCommand('NEXT');
        }
      } else if (event.shiftKey && lower === 'p') {
        if (session?.hasPrevious && pm.busyAction !== 'PREVIOUS') {
          event.preventDefault();
          pm.sendCommand('PREVIOUS');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [autoplayEnabled, canControl, nextTrack, pm, session]);

  const loadRecent = useCallback(async () => {
    try {
      const data = await privateMediaApi.getRecent(10);
      setRecentVideos(data.videos || []);
    } catch {
      setRecentVideos([]);
    }
  }, []);

  useEffect(() => { loadRecent(); }, [loadRecent, pm.roomMode, session?.video?.videoId]);

  /**
   * Two distinct intents, never merged:
   *   playNow  → LOAD_VIDEO  (this becomes the current track)
   *   queue    → QUEUE_ADD   (plays after the current track, same session)
   *
   * Nghe riêng defaults to "phát ngay" and Nghe chung defaults to "thêm vào hàng
   * chờ", exactly like before; both now expose the other action explicitly.
   */
  const loadVideo = useCallback(async (video, queue = [], options = {}) => {
    if (!video?.videoId) return null;
    const shared = pm.roomMode === 'shared';
    const playNow = options.playNow ?? !shared;
    const action = playNow ? 'LOAD_VIDEO' : 'QUEUE_ADD';
    return pm.sendCommand(action, { ...video, queue }, {
      busyKey: `${playNow ? 'load' : 'queue'}:${video.videoId}`,
    });
  }, [pm]);

  const runSearch = useCallback(async (event) => {
    event?.preventDefault?.();
    const term = query.trim();
    if (!term) return;
    setSearching(true);
    setSearchNote(null);
    setResults([]);
    try {
      const tokens = term.split(/[\s,]+/).map((token) => token.trim()).filter(Boolean);
      const allLinks = tokens.length > 0 && tokens.every(looksLikeYouTubeInput);

      if (allLinks) {
        const resolved = [];
        for (const token of tokens.slice(0, 20)) {
          try {
            const { video } = await privateMediaApi.resolveYouTube(token);
            if (video?.videoId && !resolved.some((item) => item.videoId === video.videoId)) resolved.push(video);
          } catch { /* skip a broken link */ }
        }
        if (!resolved.length) { setSearchNote('Không đọc được link nào. Kiểm tra lại link YouTube.'); return; }
        setResults(resolved);
        setSearchNote(`Tìm thấy ${resolved.length} bài. Chọn Phát ngay hoặc Thêm vào hàng chờ.`);
        return;
      }

      if (!searchAvailable) {
        setSearchNote('Tìm theo tên đang tạm ngưng. Bạn vẫn có thể tra liên kết YouTube.');
        return;
      }
      const data = await privateMediaApi.searchYouTube(term);
      setResults(data.items || []);
      if (!data.items?.length) setSearchNote('Không tìm thấy video phù hợp.');
    } catch (err) {
      const code = codeFrom(err);
      if (code === 'YOUTUBE_SEARCH_UNAVAILABLE') {
        setSearchNote('Tìm theo tên đang tạm ngưng. Bạn vẫn có thể tra liên kết YouTube.');
      } else if (code === 'INVALID_VIDEO') {
        setSearchNote('Link YouTube không hợp lệ.');
      } else {
        setSearchNote(messageFrom(err, 'Không tìm được video.'));
      }
    } finally {
      setSearching(false);
    }
  }, [query, searchAvailable]);

  // ── Save to playlist (from any search result) ────────────────────────────
  // Distinct from "hàng chờ": a queue is this session, a playlist is stored.
  const toast = useToast();
  const [saveTarget, setSaveTarget] = useState(null);
  const [saveChoice, setSaveChoice] = useState('');
  const [saveNewTitle, setSaveNewTitle] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const editablePlaylists = useMemo(
    () => playlists.list.filter((playlist) => playlist.editable),
    [playlists.list],
  );

  const openSaveDialog = useCallback(async (video) => {
    if (!video?.videoId) return;
    setSaveTarget(video);
    setSaveError(null);
    setSaveNewTitle('');
    setSaveChoice('');
    const list = await playlists.refresh();
    const editable = (list || []).filter((playlist) => playlist.editable);
    if (editable.length === 1) setSaveChoice(String(editable[0].id));
  }, [playlists]);

  const confirmSave = useCallback(async () => {
    if (!saveTarget || saveBusy) return;
    setSaveBusy(true);
    setSaveError(null);
    try {
      let playlistId = saveChoice ? Number(saveChoice) : null;
      let title = editablePlaylists.find((playlist) => String(playlist.id) === String(playlistId))?.title || 'playlist';
      if (!playlistId) {
        const name = saveNewTitle.trim();
        if (!name) {
          setSaveError('Chọn một playlist hoặc đặt tên playlist mới.');
          return;
        }
        const created = await playlists.create({ title: name });
        if (!created?.playlist) {
          setSaveError('Không tạo được playlist.');
          return;
        }
        playlistId = created.playlist.id;
        title = created.playlist.title;
      }
      const result = await playlists.addItems(playlistId, [saveTarget]);
      if (!result) {
        setSaveError('Không lưu được video. Thử lại sau.');
        return;
      }
      toast.success(`Đã lưu “${saveTarget.title || saveTarget.videoId}” vào ${title}.`);
      setSaveTarget(null);
    } finally {
      setSaveBusy(false);
    }
  }, [saveTarget, saveBusy, saveChoice, saveNewTitle, playlists, editablePlaylists, toast]);

  // ── Mini window (Document Picture-in-Picture) ────────────────────────────
  const [miniOpen, setMiniOpen] = useState(false);
  const [miniWindow, setMiniWindow] = useState(null);
  const [miniNote, setMiniNote] = useState(null);
  const miniWindowRef = useRef(null);
  const [miniTheme, setMiniTheme] = useState(() => {
    try {
      const stored = localStorage.getItem(MINI_THEME_KEY);
      return stored === 'light' || stored === 'dark' ? stored : 'auto';
    } catch {
      return 'auto';
    }
  });

  const closeMini = useCallback(() => {
    setMiniOpen(false);
    const win = miniWindowRef.current;
    miniWindowRef.current = null;
    setMiniWindow(null);
    try { win?.close(); } catch { /* already closed */ }
  }, []);

  const openMini = useCallback(async () => {
    setMiniNote(null);
    if (miniOpen) { closeMini(); return; }
    if (typeof window === 'undefined' || !window.isSecureContext) {
      setMiniNote('Cửa sổ nổi cần HTTPS hoặc localhost. Trang đang chạy qua HTTP nên chỉ dùng thanh điều khiển trong trang (vẫn đủ 5 nút).');
      return;
    }
    if (!('documentPictureInPicture' in window)) {
      setMiniNote('Trình duyệt này không hỗ trợ cửa sổ nổi (cần Chrome/Edge 116+). Dùng thanh điều khiển trong trang — vẫn đủ 5 nút.');
      return;
    }
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: PIP_WIDTH, height: PIP_HEIGHT, disallowReturnToOpener: false });
      miniWindowRef.current = win;
      const enforceSize = () => { try { win.resizeTo(PIP_WIDTH, PIP_HEIGHT); } catch { /* unsupported */ } };
      enforceSize();
      setTimeout(enforceSize, 120);
      setTimeout(enforceSize, 500);
      setMiniWindow(win);
      setMiniOpen(true);
    } catch (error) {
      setMiniNote(`Không mở được cửa sổ nổi (${error?.name || 'lỗi'}). Dùng thanh điều khiển trong trang.`);
    }
  }, [miniOpen, closeMini]);

  // The controller belongs to the shell now, so the window survives navigation.
  useEffect(() => () => {
    const win = miniWindowRef.current;
    miniWindowRef.current = null;
    try { win?.close(); } catch { /* already closed */ }
  }, []);

  const changeMiniTheme = (value) => {
    setMiniTheme(value);
    try { localStorage.setItem(MINI_THEME_KEY, value); } catch { /* private mode */ }
  };

  // ── Owner: access management ─────────────────────────────────────────────
  const [grants, setGrants] = useState([]);
  const [grantsLoading, setGrantsLoading] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [people, setPeople] = useState([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [grantTarget, setGrantTarget] = useState(null);
  const [grantDraft, setGrantDraft] = useState({ view: true, queue: true, control: true, telegram: false, hotkey: false });
  const [grantSaving, setGrantSaving] = useState(false);
  const [grantError, setGrantError] = useState(null);
  const [auditEntries, setAuditEntries] = useState([]);
  const [telegramCode, setTelegramCode] = useState(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramNote, setTelegramNote] = useState(null);
  const [deviceCode, setDeviceCode] = useState(null);
  const [deviceNote, setDeviceNote] = useState(null);
  const [deviceBusy, setDeviceBusy] = useState(false);

  const loadGrants = useCallback(async () => {
    if (!permissions.manageAccess) return;
    setGrantsLoading(true);
    try {
      const data = await privateMediaApi.listGrants();
      setGrants(data.grants || []);
    } catch {
      setGrants([]);
    } finally {
      setGrantsLoading(false);
    }
  }, [permissions.manageAccess]);

  const loadAudit = useCallback(async () => {
    if (!permissions.manageAccess) return;
    try {
      const data = await privateMediaApi.listAudit(30);
      setAuditEntries(data.entries || []);
    } catch {
      setAuditEntries([]);
    }
  }, [permissions.manageAccess]);

  useEffect(() => { if (toolsOpen) loadGrants(); }, [toolsOpen, loadGrants]);
  useEffect(() => { if (toolsOpen) loadAudit(); }, [toolsOpen, loadAudit]);

  useEffect(() => {
    if (!permissions.manageAccess) return undefined;
    const term = peopleQuery.trim();
    if (term.length < 2) { setPeople([]); return undefined; }
    let active = true;
    setPeopleLoading(true);
    const timer = setTimeout(() => {
      privateMediaApi.searchUsers(term)
        .then((data) => { if (active) setPeople(data.users || []); })
        .catch(() => { if (active) setPeople([]); })
        .finally(() => { if (active) setPeopleLoading(false); });
    }, 280);
    return () => { active = false; clearTimeout(timer); };
  }, [peopleQuery, permissions.manageAccess]);

  const openGrantDialog = (person) => {
    setGrantTarget(person);
    setGrantError(null);
    const existing = grants.find((grant) => String(grant.userId) === String(person.id) && grant.active);
    setGrantDraft(existing ? { ...existing.permissions } : { view: true, queue: true, control: true, telegram: false, hotkey: false });
  };

  const submitGrant = async () => {
    if (!grantTarget) return;
    setGrantSaving(true);
    setGrantError(null);
    try {
      await privateMediaApi.createGrant({ userId: grantTarget.id, permissions: grantDraft });
      setGrantTarget(null);
      setPeopleQuery('');
      setPeople([]);
      await loadGrants();
    } catch (err) {
      setGrantError(messageFrom(err, 'Không cấp được quyền.'));
    } finally {
      setGrantSaving(false);
    }
  };

  const revokeGrant = async (userId) => {
    try {
      await privateMediaApi.revokeGrant(userId);
      await loadGrants();
    } catch (err) {
      pm.setError(messageFrom(err, 'Không thu hồi được quyền.'));
    }
  };

  const createTelegramCode = async () => {
    setTelegramBusy(true);
    setTelegramNote(null);
    try {
      setTelegramCode(await privateMediaApi.createTelegramCode());
    } catch (err) {
      setTelegramNote(codeFrom(err) === 'TELEGRAM_DISABLED'
        ? 'Bot Telegram chưa được cấu hình trên máy chủ (TELEGRAM_BOT_TOKEN).'
        : messageFrom(err, 'Không tạo được mã liên kết.'));
    } finally {
      setTelegramBusy(false);
    }
  };

  const unlinkTelegram = async () => {
    setTelegramBusy(true);
    try {
      await privateMediaApi.unbindTelegram();
      setTelegramCode(null);
      await pm.refreshStatus();
    } catch (err) {
      setTelegramNote(messageFrom(err, 'Không hủy được liên kết.'));
    } finally {
      setTelegramBusy(false);
    }
  };

  const createDeviceCode = async () => {
    setDeviceBusy(true);
    setDeviceNote(null);
    try {
      setDeviceCode(await privateMediaApi.createDeviceCode());
    } catch (err) {
      setDeviceNote(messageFrom(err, 'Không tạo được mã ghép nối.'));
    } finally {
      setDeviceBusy(false);
    }
  };

  const revokeDevice = async (id) => {
    try {
      await privateMediaApi.revokeDevice(id);
      await pm.refreshStatus();
    } catch (err) {
      setDeviceNote(messageFrom(err, 'Không thu hồi được thiết bị.'));
    }
  };

  const copy = async (value) => {
    try { await navigator.clipboard.writeText(value); } catch { /* clipboard blocked */ }
  };

  const telegramBinding = status?.telegram?.binding || null;
  const activeDevices = useMemo(() => (status?.devices || []).filter((device) => device.active), [status?.devices]);
  const playerOnline = Boolean(session?.playerOnline) && pm.socketConnected;

  if (accessLoading) return null;
  // The route guard owns the "no access" presentation; this is only a render
  // guard so the page never mounts against a missing entitlement.
  if (!pm.entitled) return null;

  return (
    <PageShell className="pm-page pm-desk">
      <PageHeader
        eyebrow="WORKRANK  /  PHÒNG NGHE"
        title="Điều khiển media"
        description="Nghe riêng hoặc nghe chung với mọi người trong phòng."
        actions={(
          <div className="pm-header-actions">
            <SegmentedControl
              ariaLabel="Chế độ nghe"
              value={pm.roomMode}
              onChange={pm.setRoomMode}
              options={[{ key: 'private', label: 'Nghe riêng' }, { key: 'shared', label: 'Nghe chung' }]}
            />
            <button
              type="button"
              className={`pm-wallet-chip${economy.activelyEarning ? ' is-earning' : ''}`}
              onClick={() => { setMarketOpen(true); economy.refresh({ silent: true }); }}
              aria-label="Mở Chợ Công Sở"
              title="Mở Chợ Công Sở · Nghe nhạc nhận 200đ/phút"
            >
              <Wallet size={14} aria-hidden="true" />
              {economy.activelyEarning && <i className="pm-live-dot" aria-hidden="true" />}
              <strong>
                {economy.maskBalance
                  ? '••••••đ'
                  : <AnimatedNumber value={economy.wallet.netWorth} duration={450} formatFn={formatVndCompact} />}
              </strong>
              {economy.earnedBadge && <em className="pm-wallet-chip__earned">{economy.earnedBadge}</em>}
            </button>
            <Button variant={miniOpen ? 'primary' : 'secondary'} size="sm" onClick={openMini}>
              <PictureInPicture2 size={14} aria-hidden="true" />
              {miniOpen ? 'Đóng cửa sổ nhỏ' : 'Cửa sổ nhỏ'}
            </Button>
          </div>
        )}
      />

      {miniNote && <div className="pm-inline-notice"><Notice type="info" icon={PictureInPicture2}>{miniNote}</Notice></div>}
      {pm.error && <div className="pm-inline-notice"><Notice type="error" icon={X}>{pm.error}</Notice></div>}

      <div className="pm-layout">
        <div className="pm-main">
          {/* Compact, neutral audio-only player */}
          <Card className="pm-now" aria-label="Bài đang nghe">
            <div className="pm-now__head">
              <div className="pm-now__art" aria-hidden="true">
                <Radio size={18} />
              </div>
              <div className="pm-now__meta">
                <span className="pm-now__eyebrow">
                  <span className={`pm-now__dot${session?.status === 'PLAYING' ? ' is-live' : ''}`} aria-hidden="true" />
                  {pm.roomMode === 'shared' ? 'Phòng nghe chung' : 'Chỉ phát âm thanh'}
                  {session?.video && (
                    <span className="pm-now__status-inline">
                      · {session.status === 'PLAYING' ? 'Đang phát' : session.status === 'PAUSED' ? 'Tạm dừng' : 'Đã dừng'}
                    </span>
                  )}
                </span>
                <h2 title={session?.video?.title || ''}>
                  {session?.video?.title || 'Chưa có video nào đang phát'}
                </h2>
                <p>
                  {session?.video
                    ? (session.video.channelTitle || 'YouTube')
                    : 'Tìm video hoặc chọn từ danh sách phát bên dưới.'}
                </p>
              </div>
            </div>

            <TransportBar
              canControl={canControl}
              activationNeeded={pm.player.activationNeeded}
              onActivate={() => pm.player.activationRef.current?.activate()}
              nextTitle={nextTrack?.title || suggestedNext?.title || null}
            />

            <div className="pm-now__footer">
              {(nextTrack || autoplayEnabled) ? (
                <button
                  type="button"
                  className="pm-now__up-next"
                  disabled={!canControl || !session?.video || pm.busyAction === 'NEXT'}
                  onClick={() => pm.sendCommand('NEXT')}
                  title={canControl && session?.video
                    ? `Bấm để chuyển ngay sang: ${nextTrack?.title || suggestedNext?.title || 'bài tiếp theo'}`
                    : undefined}
                >
                  {pm.busyAction === 'NEXT'
                    ? <Loader2 size={13} className="pm-spin" aria-hidden="true" />
                    : <SkipForward size={13} aria-hidden="true" />}
                  <span>{nextTrack ? 'Tiếp theo' : 'Gợi ý'}</span>
                  <strong>
                    {nextTrack
                      ? (nextTrack.title || nextTrack.videoId)
                      : suggestedLoading
                        ? 'Đang tìm video gợi ý…'
                        : (suggestedNext?.title || suggestedNext?.videoId || 'Tự chuyển video gợi ý khi hết bài')}
                  </strong>
                </button>
              ) : (
                <span className="pm-now__idle-next">Chưa có bài kế tiếp</span>
              )}

              <button
                type="button"
                role="switch"
                aria-checked={autoplayEnabled}
                aria-label="Tự phát gợi ý"
                className={`pm-autoplay-chip${autoplayEnabled ? ' is-on' : ''}`}
                disabled={!canControl || !relatedAvailable || pm.busyAction === 'SET_AUTOPLAY'}
                onClick={toggleAutoplay}
                title={relatedAvailable
                  ? 'Tự phát gợi ý YouTube khi hết hàng chờ'
                  : 'Cần cấu hình YOUTUBE_API_KEY trên máy chủ để lấy video gợi ý'}
              >
                <Sparkles size={13} aria-hidden="true" />
                <span>Tự phát gợi ý</span>
              </button>
            </div>

            {pm.player.waitingForAdvance && (
              <p className="pm-now__handoff" role="status">
                <Loader2 size={13} className="pm-spin" aria-hidden="true" /> Đang chuyển sang bài tiếp theo…
              </p>
            )}
            {pm.player.otherTab && (
              <p className="pm-now__handoff">
                Tab này đang tắt tiếng để tránh trùng âm thanh.
                {' '}
                <button type="button" className="pm-link" onClick={pm.player.takeOver}>Phát ở tab này</button>
              </p>
            )}
            {pm.player.notice && <p className="pm-search__note" role="status">{pm.player.notice}</p>}
          </Card>

          {compact && (
            <nav className="pm-mobile-views" aria-label="Khu vực Media">
              <SegmentedControl
                ariaLabel="Hiển thị"
                value={mobileSection}
                onChange={setMobileSection}
                options={[
                  { key: 'library', label: queuedCount > 0 ? `Thư viện (${queuedCount})` : 'Thư viện' },
                  {
                    key: 'community',
                    label: pm.chat.unread
                      ? `Cộng đồng (${pm.chat.unread > 9 ? '9+' : pm.chat.unread})`
                      : 'Cộng đồng',
                  },
                ]}
              />
            </nav>
          )}

          {/* Single tabbed Library card: Tìm kiếm · Hàng chờ · Danh sách phát */}
          <Card
            className="pm-library pm-view"
            hidden={!showLibraryCol}
            aria-hidden={!showLibraryCol}
            inert={!showLibraryCol ? '' : undefined}
          >
            <div className="pm-card-tabs">
              <SegmentedControl
                ariaLabel="Thư viện media"
                value={libraryTab}
                onChange={setLibraryTab}
                options={[
                  { key: 'search', label: 'Tìm kiếm' },
                  { key: 'queue', label: queuedCount > 0 ? `Hàng chờ (${queuedCount})` : 'Hàng chờ' },
                  { key: 'playlists', label: 'Danh sách phát' },
                ]}
              />
            </div>

            <div
              className="pm-search pm-tab-pane"
              hidden={!showSearchPane}
              aria-hidden={!showSearchPane}
              inert={!showSearchPane ? '' : undefined}
            >
              <form onSubmit={runSearch} className="pm-search__form">
                <div className="pm-search__field">
                  <Search size={16} aria-hidden="true" />
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={searchAvailable ? 'Tìm video YouTube hoặc dán link…' : 'Dán link YouTube — nhiều link cách nhau bởi dấu cách…'}
                    aria-label="Tìm video YouTube hoặc dán link"
                    spellCheck={false}
                  />
                  {query && (
                    <button type="button" className="pm-search__clear" onClick={() => { setQuery(''); setResults([]); setSearchNote(null); }} aria-label="Xóa nội dung tìm kiếm">
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <Button type="submit" variant="primary" disabled={searching || !query.trim()}>
                  {searching ? <Loader2 size={15} className="pm-spin" aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
                  {searchAvailable ? 'Tìm' : 'Tra liên kết'}
                </Button>
              </form>

              {searchNote && <p role="status" className="pm-search__note">{searchNote}</p>}
              {!searching && results.length > 1 && (
                <div className="pm-search__bulk">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canQueue || Boolean(pm.busyAction)}
                    onClick={() => loadVideo(results[0], results.slice(0, 50), { playNow: false })}
                  >
                    <ListPlus size={14} aria-hidden="true" /> Thêm {Math.min(results.length, 50)} kết quả vào hàng chờ
                  </Button>
                </div>
              )}
              {!searchAvailable && !searchNote && (
                <p className="pm-search__note">
                  Tìm theo tên đang tạm ngưng. Dán liên kết YouTube để chọn bài trước khi phát.
                </p>
              )}

              {searching && (
                <div className="pm-results" aria-busy="true">
                  {[0, 1, 2].map((key) => (
                    <div key={key} className="pm-result is-skeleton">
                      <div className="pm-result__body"><Skeleton height={13} width="70%" /><Skeleton height={11} width="40%" /></div>
                    </div>
                  ))}
                </div>
              )}

              {!searching && results.length > 0 && (
                <ul className="pm-results">
                  {results.map((item, index) => (
                    <ResultRow
                      key={item.videoId}
                      item={item}
                      index={index}
                      isCurrent={currentVideoId === item.videoId}
                      canControl={canControl}
                      canQueue={canQueue}
                      busyAction={pm.busyAction}
                      onPlay={(v) => loadVideo(v, [], { playNow: true })}
                      onQueue={(v) => loadVideo(v, [], { playNow: false })}
                      onSave={openSaveDialog}
                      subMeta={`${item.channelTitle || 'YouTube'}${item.durationSeconds ? ` · ${formatTime(item.durationSeconds)}` : ''}`}
                    />
                  ))}
                </ul>
              )}

              {!searching && !query.trim() && results.length === 0 && recentVideos.length > 0 && (
                <div className="pm-recent">
                  <div className="pm-recent__head">
                    <span>Đã phát gần đây</span>
                    <button type="button" onClick={loadRecent} aria-label="Làm mới danh sách gần đây"><RefreshCw size={13} aria-hidden="true" /></button>
                  </div>
                  <ul className="pm-results">
                    {recentVideos.slice(0, 5).map((item, index) => (
                      <ResultRow
                        key={item.videoId}
                        item={item}
                        index={index}
                        isCurrent={currentVideoId === item.videoId}
                        canControl={canControl}
                        canQueue={canQueue}
                        busyAction={pm.busyAction}
                        onPlay={(v) => loadVideo(v, [], { playNow: true })}
                        onQueue={(v) => loadVideo(v, [], { playNow: false })}
                        onSave={openSaveDialog}
                        subMeta={`${item.channelTitle || 'YouTube'}${item.lastPlayedAt ? ` · ${relativeTime(item.lastPlayedAt)}` : ''}`}
                      />
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div
              className="pm-queue-card pm-tab-pane"
              hidden={!showQueuePane}
              aria-hidden={!showQueuePane}
              inert={!showQueuePane ? '' : undefined}
            >
              <div className="pm-queue-card__head">
                <div className="pm-queue-card__title">
                  <h2>Hàng chờ <span className="pm-count">{queuedCount}</span></h2>
                  {session?.playlist && (
                    <span className="pm-queue-card__source">
                      {session.playlist.title} · {session.playlist.mode === 'shuffle' ? 'ngẫu nhiên' : 'tuần tự'} · còn {session.playlist.remaining}/{session.playlist.total}
                    </span>
                  )}
                </div>
                {canControl && queuedCount > 0 && (
                  <Button size="sm" variant="secondary" disabled={Boolean(pm.busyAction)} onClick={() => pm.sendCommand('QUEUE_CLEAR')}>
                    Xóa hàng chờ
                  </Button>
                )}
              </div>

              {session?.queue?.length ? (
                <AnimatedList className="pm-queue">
                  {session.queue.map((item, index) => (
                    <AnimatedListItem key={item.id} index={index} className="pm-queue__row">
                      <span className="pm-queue__number">{String(index + 1).padStart(2, '0')}</span>
                      <strong>{item.title || item.videoId}</strong>
                      {item.source === 'playlist' && <em className="pm-queue__tag">playlist</em>}
                      {canControl && (
                        <>
                          <button
                            type="button"
                            disabled={index === 0 || Boolean(pm.busyAction)}
                            aria-label={`Đưa ${item.title} lên trước`}
                            onClick={() => {
                              const ids = session.queue.map((entry) => entry.id);
                              [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
                              pm.sendCommand('QUEUE_REORDER', { itemIds: ids });
                            }}
                          >
                            <ArrowUp size={16} aria-hidden="true" />
                          </button>
                          <button type="button" disabled={Boolean(pm.busyAction)} aria-label={`Xóa ${item.title} khỏi hàng chờ`} onClick={() => pm.sendCommand('QUEUE_REMOVE', { itemId: item.id })}>
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </AnimatedListItem>
                  ))}
                </AnimatedList>
              ) : (
                <p className="pm-rail__note">Chưa có bài trong hàng chờ. Bấm nút dấu cộng ở kết quả tìm kiếm để thêm bài nghe tiếp.</p>
              )}

              {queuedCount > 0 && (
                <p className="pm-rail__note pm-queue-card__auto">
                  Hết bài sẽ tự phát bài kế tiếp trong hàng chờ.
                </p>
              )}
            </div>

            <div
              className="pm-tab-pane"
              hidden={!showPlaylistsPane}
              aria-hidden={!showPlaylistsPane}
              inert={!showPlaylistsPane ? '' : undefined}
            >
              <PlaylistPanel embedded canPlay={canControl} canQueue={canQueue} />
            </div>
          </Card>
        </div>

        <aside
          className="pm-rail pm-view"
          hidden={!showCommunityCol}
          aria-hidden={!showCommunityCol}
          inert={!showCommunityCol ? '' : undefined}
        >
          <Card className="pm-community" aria-label="Cộng đồng phòng nghe">
            <div className="pm-card-tabs">
              <SegmentedControl
                ariaLabel="Cộng đồng"
                value={communityTab}
                onChange={setCommunityTab}
                options={[
                  {
                    key: 'chat',
                    label: pm.chat.unread ? `Chat (${pm.chat.unread > 9 ? '9+' : pm.chat.unread})` : 'Chat',
                  },
                  { key: 'room', label: roomPeople > 0 ? `Phòng (${roomPeople})` : 'Phòng' },
                  { key: 'rank', label: 'Xếp hạng' },
                ]}
              />
            </div>

            <div
              className="pm-community__pane pm-community__pane--chat"
              hidden={!showChatPane}
              aria-hidden={!showChatPane}
              inert={!showChatPane ? '' : undefined}
            >
              <ChatPanel embedded userId={user?.id} visible={showChatPane} />
            </div>

            <div
              className="pm-community__pane pm-community__pane--scroll"
              hidden={!showRoomPane}
              aria-hidden={!showRoomPane}
              inert={!showRoomPane ? '' : undefined}
            >
              <ListeningRoom embedded />
            </div>

            <div
              className="pm-community__pane pm-community__pane--scroll"
              hidden={!showRankPane}
              aria-hidden={!showRankPane}
              inert={!showRankPane ? '' : undefined}
            >
              <ListeningStats embedded economy={economy} visible={showRankPane} />
            </div>
          </Card>
        </aside>
      </div>

      <section className="pm-management" aria-label="Thiết bị và quản lý">
        <Button
          type="button" variant="secondary" aria-expanded={toolsOpen} aria-controls="pm-management-content"
          onClick={() => setToolsOpen((value) => !value)}
        >
          <MonitorSmartphone size={16} aria-hidden="true" /> Thiết bị &amp; quản lý
        </Button>
        <AnimatedCollapse isOpen={toolsOpen}>
          <fieldset id="pm-management-content" className="pm-management__body" disabled={!toolsOpen} inert={!toolsOpen ? '' : undefined}>
          <Card className="pm-status">
            <h2 className="pm-rail__title">Kết nối</h2>
            <ul className="pm-status__list">
              <li className={playerOnline ? 'is-on' : 'is-off'}>
                <MonitorPlay size={16} aria-hidden="true" /><span>Trình phát</span>
                <b>{playerOnline ? 'Đã kết nối' : 'Ngoại tuyến'}</b>
              </li>
              <li className={telegramBinding ? 'is-on' : 'is-off'}>
                <Send size={16} aria-hidden="true" /><span>Telegram</span>
                <b>{telegramBinding ? 'Đã liên kết' : 'Chưa liên kết'}</b>
              </li>
              <li className={activeDevices.length ? 'is-on' : 'is-off'}>
                <Keyboard size={16} aria-hidden="true" /><span>Mac Hotkey</span>
                <b>{activeDevices.length ? 'Đang hoạt động' : 'Chưa ghép nối'}</b>
              </li>
            </ul>
            {session?.video && (
              <p className="pm-status__hint">Đang phát: <strong>{session.video.title || session.video.videoId}</strong></p>
            )}
            {pm.player.otherTab && (
              <p className="pm-status__hint">
                Tab này không phát âm thanh. <button type="button" className="pm-link" onClick={pm.player.takeOver}>Phát ở tab này</button>
              </p>
            )}
          </Card>

          <Card className="pm-rail-card">
            <h2 className="pm-rail__title"><PictureInPicture2 size={15} aria-hidden="true" /> Màu cửa sổ nhỏ</h2>
            <SegmentedControl
              ariaLabel="Màu cửa sổ nhỏ"
              value={miniTheme}
              onChange={changeMiniTheme}
              options={[{ key: 'auto', label: 'Tự động' }, { key: 'light', label: 'Sáng' }, { key: 'dark', label: 'Tối' }]}
            />
            <p className="pm-rail__note">
              <strong>Tự động</strong> theo giao diện sáng/tối của máy — giống thanh tab Chrome.
              Trình duyệt chặn đọc màu của tab khác nên không khớp chính xác trang đang mở được.
            </p>
          </Card>

          {permissions.telegram && (
            <Card className="pm-rail-card">
              <h2 className="pm-rail__title"><Send size={15} aria-hidden="true" /> Telegram</h2>
              {telegramBinding ? (
                <>
                  <p className="pm-rail__text">Đã liên kết với <strong>@{telegramBinding.username || telegramBinding.telegramUserId}</strong>.</p>
                  <Button variant="danger" size="sm" onClick={unlinkTelegram} disabled={telegramBusy}><Trash2 size={14} aria-hidden="true" /> Hủy liên kết</Button>
                </>
              ) : telegramCode ? (
                <>
                  <p className="pm-rail__text">
                    Gửi lệnh sau cho bot {telegramCode.botUsername ? `@${telegramCode.botUsername}` : 'Telegram'} trong {Math.round(telegramCode.expiresInSeconds / 60)} phút:
                  </p>
                  <div className="pm-code">
                    <code>/start {telegramCode.code}</code>
                    <button type="button" onClick={() => copy(`/start ${telegramCode.code}`)} aria-label="Sao chép mã"><Copy size={14} aria-hidden="true" /></button>
                  </div>
                  <Button variant="secondary" size="sm" onClick={pm.refreshStatus}><Check size={14} aria-hidden="true" /> Tôi đã liên kết</Button>
                </>
              ) : (
                <>
                  <p className="pm-rail__text">Tạo mã một lần để liên kết tài khoản Telegram với Work Rank.</p>
                  <Button variant="secondary" size="sm" onClick={createTelegramCode} disabled={telegramBusy || !status?.telegram?.enabled}>
                    <Link2 size={14} aria-hidden="true" /> Tạo mã liên kết
                  </Button>
                  {!status?.telegram?.enabled && <p className="pm-rail__note">Bot chưa được cấu hình trên máy chủ (TELEGRAM_BOT_TOKEN).</p>}
                </>
              )}
              {telegramNote && <p className="pm-rail__note">{telegramNote}</p>}
            </Card>
          )}

          {permissions.hotkey && (
            <Card className="pm-rail-card">
              <h2 className="pm-rail__title"><Keyboard size={15} aria-hidden="true" /> Phím tắt toàn hệ thống <em className="pm-rail__optional">tùy chọn</em></h2>
              <p className="pm-rail__note pm-rail__note--top">
                Không bắt buộc. Nếu chỉ cần bấm nút, dùng <strong>cửa sổ nhỏ</strong> — nó luôn nổi trên các ứng dụng khác, không cần ghép nối.
              </p>
              <ul className="pm-devices">
                {activeDevices.length === 0 && <li className="pm-devices__empty">Chưa có thiết bị nào được ghép nối.</li>}
                {activeDevices.map((device) => (
                  <li key={device.id}>
                    <MonitorSmartphone size={15} aria-hidden="true" />
                    <div>
                      <strong>{device.name}</strong>
                      <span>{device.lastSeenAt ? `Hoạt động ${relativeTime(device.lastSeenAt)}` : 'Chưa hoạt động'}</span>
                    </div>
                    <button type="button" onClick={() => revokeDevice(device.id)} aria-label={`Thu hồi ${device.name}`} title="Thu hồi thiết bị">
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              {deviceCode ? (
                <>
                  <div className="pm-code">
                    <code>{deviceCode.code}</code>
                    <button type="button" onClick={() => copy(deviceCode.code)} aria-label="Sao chép mã ghép nối"><Copy size={14} aria-hidden="true" /></button>
                  </div>
                  <p className="pm-rail__note">Chạy trong thư mục <code>mac-helper</code>:<br /><code>{deviceCode.helperCommand}</code></p>
                </>
              ) : (
                <Button variant="secondary" size="sm" onClick={createDeviceCode} disabled={deviceBusy}><Radio size={14} aria-hidden="true" /> Tạo mã ghép nối</Button>
              )}
              {deviceNote && <p className="pm-rail__note">{deviceNote}</p>}
            </Card>
          )}

          {permissions.manageAccess && (
            <Card className="pm-rail-card pm-access">
              <h2 className="pm-rail__title"><ShieldCheck size={15} aria-hidden="true" /> Quản lý quyền truy cập</h2>
              <div className="pm-access__search">
                <Search size={15} aria-hidden="true" />
                <input type="text" value={peopleQuery} onChange={(event) => setPeopleQuery(event.target.value)} placeholder="Tìm theo tên hoặc email" aria-label="Tìm người dùng để cấp quyền" />
                {peopleLoading && <Loader2 size={14} className="pm-spin" aria-hidden="true" />}
              </div>
              {people.length > 0 && (
                <ul className="pm-people">
                  {people.map((person) => {
                    const existing = grants.find((grant) => String(grant.userId) === String(person.id) && grant.active);
                    return (
                      <li key={person.id}>
                        <div><strong>{person.name}</strong><span>{person.email}</span></div>
                        <Button variant={existing ? 'secondary' : 'accent'} size="sm" onClick={() => openGrantDialog(person)}>
                          {existing ? 'Sửa quyền' : <><UserPlus size={14} aria-hidden="true" /> Cấp quyền</>}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="pm-grants">
                {grantsLoading ? <Skeleton height={44} /> : grants.length === 0 ? (
                  <p className="pm-rail__note">Chưa cấp quyền cho ai. Chỉ bạn — chủ sở hữu — đang có quyền truy cập.</p>
                ) : grants.map((grant) => (
                  <div key={grant.id} className={`pm-grant${grant.active ? '' : ' is-revoked'}`}>
                    <div className="pm-grant__who">
                      <strong>{grant.user?.name || `#${grant.userId}`}</strong>
                      <span>{grant.user?.email || ''}</span>
                    </div>
                    <div className="pm-grant__tags">
                      {grant.isOwner && <em className="is-owner">Chủ sở hữu</em>}
                      {!grant.isOwner && grant.active && (
                        <>
                          {grant.permissions.view && <em>Nghe</em>}
                          {grant.permissions.queue && <em>Thêm bài</em>}
                          {grant.permissions.control && <em>Điều khiển</em>}
                          {grant.permissions.telegram && <em>Telegram</em>}
                          {grant.permissions.hotkey && <em>Hotkey</em>}
                        </>
                      )}
                      {!grant.active && <em className="is-revoked">Đã thu hồi</em>}
                    </div>
                    {!grant.isOwner && grant.active && (
                      <button type="button" className="pm-grant__revoke" onClick={() => revokeGrant(grant.userId)} aria-label={`Thu hồi quyền của ${grant.user?.name || grant.userId}`} title="Thu hồi quyền">
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {permissions.manageAccess && (
            <Card className="pm-rail-card">
              <h2 className="pm-rail__title"><Cast size={15} aria-hidden="true" /> Nhật ký gần đây</h2>
              {auditEntries.length === 0 ? <p className="pm-rail__note">Chưa có hoạt động nào.</p> : (
                <ul className="pm-audit">
                  {auditEntries.map((entry) => (
                    <li key={entry.id}>
                      <span className={`pm-audit__dot${entry.action === 'ACCESS_DENIED' ? ' is-denied' : ''}`} aria-hidden="true" />
                      <div>
                        <strong>{AUDIT_LABEL[entry.action] || entry.action}</strong>
                        <span>
                          {entry.actor?.name || 'Hệ thống'}
                          {entry.target && entry.target.id !== entry.actor?.id ? ` → ${entry.target.name || entry.target.id}` : ''}
                          {' · '}{relativeTime(entry.createdAt)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          </fieldset>
        </AnimatedCollapse>
      </section>

      <MiniPlayer
        open={miniOpen}
        pipWindow={miniWindow}
        onClose={closeMini}
        volume={pm.volume.muted ? 0 : pm.volume.volume}
        onVolume={pm.volume.setVolume}
        session={session}
        canControl={canControl}
        onCommand={(action, payload) => pm.sendCommand(action, payload)}
        themeMode={miniTheme}
      />

      <OfficeMarket
        open={marketOpen}
        onClose={() => setMarketOpen(false)}
        economy={economy}
      />

      <AnimatedModal
        isOpen={Boolean(saveTarget)}
        onClose={() => { if (!saveBusy) setSaveTarget(null); }}
        title="Lưu vào playlist"
        maxWidth={440}
        actions={(
          <>
            <Button variant="secondary" onClick={() => setSaveTarget(null)} disabled={saveBusy}>Hủy</Button>
            <Button variant="primary" onClick={confirmSave} disabled={saveBusy}>
              {saveBusy ? <Loader2 size={15} className="pm-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Lưu
            </Button>
          </>
        )}
      >
        <p className="pm-modal__lead">{saveTarget?.title || saveTarget?.videoId}</p>
        {editablePlaylists.length > 0 ? (
          <div className="pm-save-list" role="radiogroup" aria-label="Chọn playlist">
            {editablePlaylists.map((playlist) => (
              <label key={playlist.id} className={`pm-save-option${String(saveChoice) === String(playlist.id) ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="pm-save-playlist"
                  value={playlist.id}
                  checked={String(saveChoice) === String(playlist.id)}
                  onChange={() => { setSaveChoice(String(playlist.id)); setSaveNewTitle(''); }}
                />
                <span>
                  <strong>{playlist.title}</strong>
                  <small>{playlist.itemCount} video · {playlist.visibility === 'shared' ? 'chia sẻ' : 'riêng tư'}</small>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="pm-rail__note">Bạn chưa có playlist nào có quyền sửa. Đặt tên bên dưới để tạo mới.</p>
        )}
        <div className="pm-save-new">
          <input
            type="text"
            value={saveNewTitle}
            onChange={(event) => { setSaveNewTitle(event.target.value); if (event.target.value) setSaveChoice(''); }}
            placeholder="Hoặc tạo playlist mới…"
            aria-label="Tên playlist mới"
            maxLength={120}
          />
        </div>
        {saveError && <Notice type="error" icon={X}>{saveError}</Notice>}
      </AnimatedModal>

      <AnimatedModal
        isOpen={Boolean(grantTarget)}
        onClose={() => setGrantTarget(null)}
        title={grantTarget ? `Quyền của ${grantTarget.name}` : ''}
        maxWidth={460}
        actions={(
          <>
            <Button variant="secondary" onClick={() => setGrantTarget(null)} disabled={grantSaving}>Hủy</Button>
            <Button variant="primary" onClick={submitGrant} disabled={grantSaving}>
              {grantSaving ? <Loader2 size={15} className="pm-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Lưu quyền
            </Button>
          </>
        )}
      >
        <p className="pm-modal__lead">{grantTarget?.email}</p>
        <div className="pm-perms">
          {[
            { key: 'view', label: 'Xem', hint: 'Mở trang và theo dõi trạng thái phát' },
            { key: 'queue', label: 'Thêm bài', hint: 'Thêm video vào hàng chờ chung' },
            { key: 'control', label: 'Điều khiển', hint: 'Phát, tạm dừng, dừng, đổi video' },
            { key: 'telegram', label: 'Telegram', hint: 'Liên kết Telegram để điều khiển từ xa' },
            { key: 'hotkey', label: 'Hotkey', hint: 'Ghép nối Mac helper và dùng F8' },
          ].map((permission) => (
            <label key={permission.key} className={`pm-perm${grantDraft[permission.key] ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                checked={Boolean(grantDraft[permission.key])}
                onChange={(event) => setGrantDraft((previous) => ({ ...previous, [permission.key]: event.target.checked }))}
              />
              <span><strong>{permission.label}</strong><small>{permission.hint}</small></span>
            </label>
          ))}
        </div>
        {grantError && <Notice type="error" icon={X}>{grantError}</Notice>}
      </AnimatedModal>
    </PageShell>
  );
}
