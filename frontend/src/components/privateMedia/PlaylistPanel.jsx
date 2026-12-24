import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown, ChevronUp, Download, ListMusic, Loader2, Play, Plus,
  RefreshCw, Search, Shuffle, Trash2, X,
} from 'lucide-react';
import { usePrivateMedia } from '../../context/PrivateMediaContext';
import { privateMediaApi } from '../../services/privateMediaApi';
import { formatTime } from './mediaTime';
import { reorderedItemIds } from './playlistOrder';

/**
 * DANH SÁCH PHÁT
 *
 * Three sources in one panel:
 *   Có sẵn  → curated catalog (read-only, seeded from verified YouTube data)
 *   Của tôi → the caller's own playlists (full CRUD)
 *   +       → create empty, or import a YouTube playlist by URL
 *
 * The panel never decides permissions: `playlist.editable` comes from the
 * server, and every write is re-authorized there.
 */

const TABS = [
  { key: 'curated', label: 'Có sẵn' },
  { key: 'mine', label: 'Của tôi' },
];
const PAGE_SIZE = 80;

export default function PlaylistPanel({ canPlay, canQueue, embedded = false }) {
  const { playlists, session, permissions } = usePrivateMedia();
  const [tab, setTab] = useState('curated');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftVisibility, setDraftVisibility] = useState('private');
  const [draftUrl, setDraftUrl] = useState('');
  const [note, setNote] = useState(null);
  const [adding, setAdding] = useState(false);
  const [addUrl, setAddUrl] = useState('');

  const detail = playlists.detail;
  const items = detail?.items || [];

  useEffect(() => {
    if (!detail) return;
    if (tab === 'mine' && !detail.editable) setTab('curated');
  }, [detail, tab]);

  const visible = useMemo(() => playlists.list.filter((playlist) => (
    tab === 'curated' ? playlist.kind === 'curated' : playlist.kind === 'user'
  )), [playlists.list, tab]);

  const filteredItems = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) => `${item.episodeNumber || ''} ${item.title || ''}`.toLowerCase().includes(term));
  }, [items, query]);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [detail?.id, query]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit],
  );
  const hiddenItemCount = Math.max(0, filteredItems.length - visibleItems.length);

  const openPlaylist = async (playlist) => {
    setQuery('');
    setNote(null);
    await playlists.select(playlist.id);
  };

  const create = async () => {
    const result = await playlists.create({ title: draftTitle, visibility: draftVisibility });
    if (result?.playlist) {
      setCreating(false);
      setDraftTitle('');
      setTab('mine');
      await openPlaylist(result.playlist);
    }
  };

  const importFromUrl = async () => {
    const result = await playlists.importFromUrl({ input: draftUrl, visibility: draftVisibility });
    if (result?.playlist) {
      setImporting(false);
      setDraftUrl('');
      setTab('mine');
      setNote(`Đã nhập ${result.imported}/${result.declaredCount} video${result.unavailable ? `, ${result.unavailable} video không phát được` : ''}.`);
      await openPlaylist(result.playlist);
    }
  };

  const addByUrl = async () => {
    const raw = addUrl.trim();
    if (!raw || !detail?.editable) return;
    setAdding(true);
    try {
      const data = await privateMediaApi.resolveYouTube(raw);
      if (data?.video) {
        const result = await playlists.addItems(detail.id, [data.video]);
        if (result) { setAddUrl(''); setNote('Đã thêm video vào danh sách phát.'); }
      }
    } catch {
      setNote('Không đọc được link YouTube này.');
    } finally {
      setAdding(false);
    }
  };

  const move = async (itemId, neighbourId) => {
    if (!detail?.editable || playlists.busy) return;
    const ids = reorderedItemIds(items, itemId, neighbourId);
    if (ids) await playlists.reorder(detail.id, ids);
  };

  const playingId = session?.video?.videoId;
  // Resume bookmark from the server: only offered when the row still exists.
  const resumeItem = detail?.progress?.itemId
    ? items.find((item) => String(item.id) === String(detail.progress.itemId) && item.available)
    : null;

  return (
    <section className={`pm-playlists${embedded ? ' is-embedded' : ''}`} aria-label="Danh sách phát">
      {embedded ? (
        <div className="pm-playlists__bar">
          <div className="pm-tabs" role="tablist" aria-label="Nguồn danh sách phát">
            {TABS.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="tab"
                aria-selected={tab === entry.key}
                className={`pm-tab${tab === entry.key ? ' is-active' : ''}`}
                onClick={() => { setTab(entry.key); setQuery(''); }}
              >
                {entry.label}
              </button>
            ))}
            <button type="button" className="pm-tab pm-tab--ghost" onClick={playlists.refresh} aria-label="Làm mới danh sách phát">
              <RefreshCw size={13} aria-hidden="true" />
            </button>
          </div>
          <div className="pm-playlists__tools">
            <button type="button" className="pm-link" onClick={() => { setCreating((value) => !value); setImporting(false); }}>
              <Plus size={14} aria-hidden="true" /> Tạo playlist
            </button>
            <button type="button" className="pm-link" onClick={() => { setImporting((value) => !value); setCreating(false); }}>
              <Download size={14} aria-hidden="true" /> Nhập YouTube
            </button>
          </div>
        </div>
      ) : (
        <div className="pm-playlists__head">
          <h2><ListMusic size={16} aria-hidden="true" /> Danh sách phát</h2>
          <div className="pm-playlists__tools">
            <button type="button" className="pm-link" onClick={() => { setCreating((value) => !value); setImporting(false); }}>
              <Plus size={14} aria-hidden="true" /> Tạo playlist
            </button>
            <button type="button" className="pm-link" onClick={() => { setImporting((value) => !value); setCreating(false); }}>
              <Download size={14} aria-hidden="true" /> Nhập từ YouTube
            </button>
          </div>
        </div>
      )}

      {creating && (
        <form
          className="pm-playlists__form"
          onSubmit={(event) => { event.preventDefault(); if (draftTitle.trim() && !playlists.busy) create(); }}
        >
          <input
            type="text"
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            placeholder="Tên playlist, ví dụ: Nhạc của tôi"
            aria-label="Tên playlist"
            maxLength={120}
          />
          <select value={draftVisibility} onChange={(event) => setDraftVisibility(event.target.value)} aria-label="Phạm vi playlist">
            <option value="private">Riêng tư</option>
            <option value="shared">Chia sẻ trong Nghe chung</option>
          </select>
          <button type="submit" className="pm-btn pm-btn--primary" disabled={!draftTitle.trim() || playlists.busy}>
            {playlists.busy ? <Loader2 size={14} className="pm-spin" aria-hidden="true" /> : null} Tạo
          </button>
        </form>
      )}

      {importing && (
        <form
          className="pm-playlists__form"
          onSubmit={(event) => { event.preventDefault(); if (draftUrl.trim() && !playlists.busy) importFromUrl(); }}
        >
          <input
            type="text"
            value={draftUrl}
            onChange={(event) => setDraftUrl(event.target.value)}
            placeholder="Dán link playlist YouTube (có list=…)"
            aria-label="Link playlist YouTube"
            spellCheck={false}
          />
          <select value={draftVisibility} onChange={(event) => setDraftVisibility(event.target.value)} aria-label="Phạm vi playlist">
            <option value="private">Riêng tư</option>
            <option value="shared">Chia sẻ trong Nghe chung</option>
          </select>
          <button type="submit" className="pm-btn pm-btn--primary" disabled={!draftUrl.trim() || playlists.busy}>
            {playlists.busy ? <Loader2 size={14} className="pm-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} Nhập
          </button>
        </form>
      )}

      {!embedded && (
        <div className="pm-tabs" role="tablist" aria-label="Nguồn danh sách phát">
          {TABS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={tab === entry.key}
              className={`pm-tab${tab === entry.key ? ' is-active' : ''}`}
              onClick={() => { setTab(entry.key); setQuery(''); }}
            >
              {entry.label}
            </button>
          ))}
          <button type="button" className="pm-tab pm-tab--ghost" onClick={playlists.refresh} aria-label="Làm mới danh sách phát">
            <RefreshCw size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      {note && <p className="pm-playlists__note">{note}</p>}

      {!detail && (
        <div className="pm-playlists__grid">
          {playlists.loading && !visible.length && <p className="pm-muted">Đang tải…</p>}
          {!playlists.loading && !visible.length && (
            <p className="pm-muted">
              {tab === 'curated'
                ? 'Danh mục có sẵn chưa được nạp trên máy chủ này.'
                : 'Bạn chưa tạo danh sách phát nào. Bấm “Tạo playlist” để bắt đầu.'}
            </p>
          )}
          {visible.map((playlist) => (
            <button key={playlist.id} type="button" className="pm-playlist-card" onClick={() => openPlaylist(playlist)}>
              <span className="pm-playlist-card__cover" style={playlist.coverUrl ? { backgroundImage: `url(${playlist.coverUrl})` } : undefined}>
                {!playlist.coverUrl && <ListMusic size={20} aria-hidden="true" />}
              </span>
              <span className="pm-playlist-card__body">
                <strong>{playlist.title}</strong>
                <small>
                  {playlist.itemCount} video
                  {playlist.kind === 'curated' ? ` · ${playlist.sourceChannel || 'YouTube'}` : playlist.visibility === 'shared' ? ' · chia sẻ' : ' · riêng tư'}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}

      {detail && (
        <div className="pm-playlist-detail">
          <div className="pm-playlist-detail__head">
            <button type="button" className="pm-link" onClick={() => playlists.select(null)}>
              <X size={14} aria-hidden="true" /> Đóng
            </button>
            <div>
              <h3>{detail.title}</h3>
              <small>
                {detail.itemCount} video
                {detail.kind === 'curated' ? ` · ${detail.sourceChannel}` : detail.visibility === 'shared' ? ' · chia sẻ trong Nghe chung' : ' · riêng tư'}
                {detail.kind === 'curated' && detail.expectedCount && detail.itemCount < detail.expectedCount
                  ? ` · còn thiếu ${detail.expectedCount - detail.itemCount}`
                  : ''}
              </small>
            </div>
            <div className="pm-playlist-detail__actions">
              {resumeItem && (
                <button
                  type="button"
                  className="pm-btn pm-btn--primary"
                  disabled={!canPlay || playlists.busy}
                  onClick={() => playlists.play(detail.id, { mode: detail.playbackMode, startItemId: resumeItem.id, repeat: detail.repeatMode })}
                  title={`Tiếp tục từ ${resumeItem.title || resumeItem.videoId}`}
                >
                  <Play size={14} aria-hidden="true" />
                  Tiếp tục {resumeItem.episodeNumber ? `từ Tập ${resumeItem.episodeNumber}` : 'từ chỗ đã nghe'}
                </button>
              )}
              <button
                type="button"
                className={resumeItem ? 'pm-btn' : 'pm-btn pm-btn--primary'}
                disabled={!canPlay || !detail.itemCount || playlists.busy}
                onClick={() => playlists.play(detail.id, { mode: detail.playbackMode, repeat: detail.repeatMode })}
                title={detail.playbackMode === 'shuffle' ? 'Phát ngẫu nhiên theo cài đặt của playlist' : 'Phát tuần tự theo cài đặt của playlist'}
              >
                <Play size={14} aria-hidden="true" /> Phát {detail.playbackMode === 'shuffle' ? 'ngẫu nhiên' : 'từ đầu'}
              </button>
              <button
                type="button"
                className="pm-btn"
                disabled={!canPlay || !detail.itemCount || playlists.busy}
                onClick={() => playlists.play(detail.id, { mode: 'shuffle', repeat: detail.repeatMode })}
              >
                <Shuffle size={14} aria-hidden="true" /> Ngẫu nhiên
              </button>
              <button
                type="button"
                className="pm-btn"
                disabled={!canQueue || !detail.itemCount || playlists.busy}
                onClick={() => playlists.enqueue(detail.id)}
              >
                <Plus size={14} aria-hidden="true" /> Vào hàng chờ
              </button>
              {detail.editable && (
                <button
                  type="button"
                  className="pm-btn pm-btn--danger"
                  disabled={playlists.busy}
                  onClick={async () => {
                    const result = await playlists.remove(detail.id);
                    if (result) setNote('Đã xóa danh sách phát.');
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" /> Xóa
                </button>
              )}
            </div>
          </div>

          {detail.editable && (
            <div className="pm-playlist-modes">
              <span className="pm-playlist-modes__label">Cách phát</span>
              <div className="pm-playlist-modes__group" role="group" aria-label="Cách phát của playlist">
                <button
                  type="button"
                  className={`pm-btn pm-btn--sm${detail.playbackMode === 'sequential' ? ' is-on' : ''}`}
                  aria-pressed={detail.playbackMode === 'sequential'}
                  disabled={playlists.busy}
                  onClick={() => playlists.update(detail.id, { playbackMode: 'sequential' })}
                >
                  Tuần tự
                </button>
                <button
                  type="button"
                  className={`pm-btn pm-btn--sm${detail.playbackMode === 'shuffle' ? ' is-on' : ''}`}
                  aria-pressed={detail.playbackMode === 'shuffle'}
                  disabled={playlists.busy}
                  onClick={() => playlists.update(detail.id, { playbackMode: 'shuffle' })}
                >
                  <Shuffle size={13} aria-hidden="true" /> Ngẫu nhiên
                </button>
              </div>
              <label className="pm-playlist-modes__repeat">
                <input
                  type="checkbox"
                  checked={detail.repeatMode === 'all'}
                  disabled={playlists.busy}
                  onChange={(event) => playlists.update(detail.id, { repeatMode: event.target.checked ? 'all' : 'off' })}
                />
                <span>Lặp lại playlist</span>
              </label>
            </div>
          )}

          {detail.editable && (
            <form
              className="pm-playlist-detail__add"
              onSubmit={(event) => { event.preventDefault(); if (addUrl.trim() && !adding) addByUrl(); }}
            >
              <input
                type="text"
                value={addUrl}
                onChange={(event) => setAddUrl(event.target.value)}
                placeholder="Dán link YouTube để thêm vào playlist này…"
                aria-label="Thêm video bằng link YouTube"
                spellCheck={false}
              />
              <button type="submit" className="pm-btn" disabled={!addUrl.trim() || adding}>
                {adding ? <Loader2 size={14} className="pm-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} Thêm
              </button>
            </form>
          )}

          <div className="pm-playlist-detail__search">
            <Search size={14} aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={detail.kind === 'curated' && detail.slug === 'conan-1-200' ? 'Tìm tập, ví dụ: 42' : 'Tìm trong playlist'}
              aria-label="Tìm trong playlist"
            />
          </div>

          <ul className="pm-playlist-items">
            {visibleItems.map((item, index) => (
              <li key={item.id} className={`pm-playlist-item${playingId === item.videoId ? ' is-current' : ''}${item.available ? '' : ' is-unavailable'}`}>
                <button
                  type="button"
                  className="pm-playlist-item__trigger"
                  disabled={!canPlay || !item.available || playlists.busy}
                  aria-label={`Phát ${item.title || item.videoId}`}
                  title={item.available ? `Bấm để phát từ ${item.title || item.videoId}` : 'Video không thể phát'}
                  onClick={() => playlists.play(detail.id, { mode: detail.playbackMode, startItemId: item.id, repeat: detail.repeatMode })}
                >
                  <span className="pm-playlist-item__index">{item.episodeNumber ? `Tập ${item.episodeNumber}` : index + 1}</span>
                  <span className="pm-playlist-item__body">
                    <strong>{item.title || item.videoId}</strong>
                    <small>
                      {item.available ? (item.durationSeconds ? formatTime(item.durationSeconds) : 'YouTube') : 'Không thể phát'}
                    </small>
                  </span>
                </button>
                {detail.editable && (
                  <div className="pm-playlist-item__actions">
                    <button type="button" disabled={index === 0 || playlists.busy} aria-label="Đưa lên" onClick={() => move(item.id, visibleItems[index - 1]?.id)}>
                      <ChevronUp size={14} aria-hidden="true" />
                    </button>
                    <button type="button" disabled={index === filteredItems.length - 1 || playlists.busy} aria-label="Đưa xuống" onClick={() => move(item.id, filteredItems[index + 1]?.id)}>
                      <ChevronDown size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Xóa ${item.title}`}
                      disabled={playlists.busy}
                      onClick={() => playlists.removeItem(detail.id, item.id)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </li>
            ))}
            {hiddenItemCount > 0 && (
              <li className="pm-playlist-item__more">
                <button
                  type="button"
                  className="pm-btn pm-btn--sm"
                  onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                >
                  Xem thêm {Math.min(PAGE_SIZE, hiddenItemCount)} / còn {hiddenItemCount} video
                </button>
              </li>
            )}
            {!filteredItems.length && <li className="pm-muted">Không có video khớp.</li>}
          </ul>

          {detail.kind === 'curated' && detail.expectedCount && detail.itemCount < detail.expectedCount && (
            <p className="pm-playlists__note">
              Danh mục mới có {detail.itemCount}/{detail.expectedCount} video được xác minh. Phần còn thiếu chưa có nguồn chính thức nên không được thêm vào.
            </p>
          )}
          {permissions.control && detail.editable && (
            <p className="pm-playlists__note">
              Chế độ mặc định khi phát: <strong>{detail.playbackMode === 'shuffle' ? 'Ngẫu nhiên' : 'Tuần tự'}</strong>.
              Dùng nút “Ngẫu nhiên” để đổi cho riêng lần phát này.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
