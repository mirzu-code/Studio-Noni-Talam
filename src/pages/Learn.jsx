import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../supabaseClient';
import {
  DEFAULT_TIKTOK_SETTINGS,
  extractTikTokVideoId,
  extractYouTubeEmbedUrl,
  fetchTikTokOEmbed,
  fetchTikTokProfileFeed,
  isTikTokUrl,
  normalizeTikTokHandle,
} from '../utils/tiktok';
import './Learn.css';

const VIDEO_CATEGORIES = [
  'Semua',
  'Asas Kuih Talam',
  'Teknik Kukusan',
  'Resipi Istimewa',
  'Tips Perniagaan',
  'TikTok Update',
];

const Learn = () => {
  const [videos, setVideos] = useState([]);
  const [tiktokSettings, setTiktokSettings] = useState(DEFAULT_TIKTOK_SETTINGS);
  const [tiktokFeedVideos, setTiktokFeedVideos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncingTikTok, setSyncingTikTok] = useState(false);
  const [activeCategory, setActiveCategory] = useState('Semua');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVideo, setSelectedVideo] = useState(null);
  const [liveCheckResult, setLiveCheckResult] = useState(null);
  const [resolvedTikTokId, setResolvedTikTokId] = useState('');

  const primaryHandle = normalizeTikTokHandle(tiktokSettings.tiktok_handle) || 'nonitalam';
  const studioHandle =
    normalizeTikTokHandle(tiktokSettings.studio_tiktok_handle) || 'studiononitalam';

  // Load published videos & TikTok settings + subscribe to realtime updates
  useEffect(() => {
    let isMounted = true;

    const loadLearningData = async () => {
      setLoading(true);
      try {
        const [{ data: videosData, error: videosErr }, { data: settingsData, error: settingsErr }] =
          await Promise.all([
            supabase
              .from('learning_videos')
              .select('*')
              .eq('is_published', true)
              .order('is_featured', { ascending: false })
              .order('created_at', { ascending: false }),
            supabase
              .from('tiktok_settings')
              .select('*')
              .eq('id', 'default')
              .maybeSingle(),
          ]);

        if (!isMounted) return;

        if (!videosErr && Array.isArray(videosData)) {
          setVideos(videosData);
          if (videosData.length > 0) {
            setSelectedVideo((prev) => prev || videosData[0]);
          }
        }

        if (!settingsErr && settingsData) {
          setTiktokSettings({ ...DEFAULT_TIKTOK_SETTINGS, ...settingsData });
        }
      } catch (err) {
        console.error('Failed to load learning data:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    loadLearningData();

    const videosChannel = supabase
      .channel('public:learning_videos')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'learning_videos' },
        (payload) => {
          if (!isMounted) return;
          if (payload.eventType === 'INSERT' && payload.new?.is_published) {
            setVideos((prev) => [payload.new, ...prev.filter((v) => v.id !== payload.new.id)]);
          } else if (payload.eventType === 'UPDATE') {
            setVideos((prev) => {
              const withoutOld = prev.filter((v) => v.id !== payload.new.id);
              if (!payload.new.is_published) return withoutOld;
              return [payload.new, ...withoutOld];
            });
            setSelectedVideo((prev) => (prev?.id === payload.new.id ? payload.new : prev));
          } else if (payload.eventType === 'DELETE') {
            setVideos((prev) => prev.filter((v) => v.id !== payload.old.id));
            setSelectedVideo((prev) => (prev?.id === payload.old.id ? null : prev));
          }
        }
      )
      .subscribe();

    const settingsChannel = supabase
      .channel('public:tiktok_settings_learn')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tiktok_settings' },
        (payload) => {
          if (payload.new && isMounted) {
            setTiktokSettings({ ...DEFAULT_TIKTOK_SETTINGS, ...payload.new });
          }
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      supabase.removeChannel(videosChannel);
      supabase.removeChannel(settingsChannel);
    };
  }, []);

  // Sync latest TikTok profile updates from /api/tiktok when enabled
  useEffect(() => {
    if (!tiktokSettings.auto_sync_enabled) {
      setTiktokFeedVideos([]);
      return undefined;
    }

    let isMounted = true;

    const syncTikTok = async () => {
      setSyncingTikTok(true);
      try {
        const handles = [primaryHandle];
        if (studioHandle && studioHandle !== primaryHandle) {
          handles.push(studioHandle);
        }

        const results = await Promise.all(handles.map((h) => fetchTikTokProfileFeed(h)));
        if (!isMounted) return;

        const merged = [];
        let liveFound = null;

        results.forEach((res, idx) => {
          if (!res) return;
          if (res.live?.isLive && !liveFound) {
            liveFound = { ...res.live, handle: handles[idx] };
          }
          if (Array.isArray(res.videos)) {
            res.videos.forEach((item) => {
              merged.push({
                id: `tiktok-${item.tiktokVideoId}`,
                title: item.title,
                description: item.description || `Kemas kini TikTok daripada @${handles[idx]}`,
                category: 'TikTok Update',
                source_type: 'tiktok',
                video_url: item.videoUrl,
                tiktok_video_id: item.tiktokVideoId,
                thumbnail_url: item.thumbnailUrl || '',
                duration: item.duration || '',
                is_published: true,
                is_featured: false,
                created_at: item.createdAt || new Date().toISOString(),
                fromTikTokSync: true,
                handle: handles[idx],
              });
            });
          }
        });

        setLiveCheckResult(liveFound);
        setTiktokFeedVideos(merged);
      } finally {
        if (isMounted) setSyncingTikTok(false);
      }
    };

    syncTikTok();
    return () => {
      isMounted = false;
    };
  }, [primaryHandle, studioHandle, tiktokSettings.auto_sync_enabled]);

  // Load TikTok official embed script for profile & video embeds
  useEffect(() => {
    const scriptId = 'tiktok-official-embed-script';
    const existing = document.getElementById(scriptId);
    if (existing) {
      existing.remove();
    }
    const script = document.createElement('script');
    script.id = scriptId;
    script.src = 'https://www.tiktok.com/embed.js';
    script.async = true;
    document.body.appendChild(script);

    return () => {
      const el = document.getElementById(scriptId);
      if (el) el.remove();
    };
  }, [primaryHandle, studioHandle, selectedVideo?.id]);

  // Combine admin-uploaded videos with any auto-synced TikTok videos (deduped)
  const allVideos = useMemo(() => {
    const existingTikTokIds = new Set(
      videos.map((v) => v.tiktok_video_id || extractTikTokVideoId(v.video_url)).filter(Boolean)
    );
    const uniqueSynced = tiktokFeedVideos.filter(
      (tv) => !existingTikTokIds.has(tv.tiktok_video_id)
    );
    return [...videos, ...uniqueSynced];
  }, [videos, tiktokFeedVideos]);

  const categories = useMemo(() => {
    const dynamicCats = allVideos.map((v) => v.category).filter(Boolean);
    return Array.from(new Set([...VIDEO_CATEGORIES, ...dynamicCats]));
  }, [allVideos]);

  const filteredVideos = useMemo(() => {
    return allVideos.filter((video) => {
      const matchesCat = activeCategory === 'Semua' || video.category === activeCategory;
      const q = searchQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        video.title?.toLowerCase().includes(q) ||
        video.description?.toLowerCase().includes(q) ||
        video.category?.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [allVideos, activeCategory, searchQuery]);

  const activePlayerVideo = selectedVideo || filteredVideos[0] || null;
  const isLiveNow = Boolean(tiktokSettings.is_live || liveCheckResult?.isLive);
  const liveLink =
    (tiktokSettings.is_live && tiktokSettings.live_url) ||
    liveCheckResult?.liveUrl ||
    `https://www.tiktok.com/@${primaryHandle}/live`;

  useEffect(() => {
    const url = activePlayerVideo?.video_url;
    const storedId =
      activePlayerVideo?.tiktok_video_id || extractTikTokVideoId(url);

    setResolvedTikTokId(storedId);
    if (!url || storedId || !isTikTokUrl(url)) return undefined;

    let isMounted = true;
    fetchTikTokOEmbed(url).then((meta) => {
      if (isMounted && meta?.videoId) setResolvedTikTokId(meta.videoId);
    });

    return () => {
      isMounted = false;
    };
  }, [activePlayerVideo?.id, activePlayerVideo?.video_url, activePlayerVideo?.tiktok_video_id]);

  const renderVideoPlayer = (video) => {
    if (!video) return null;

    const tiktokId =
      video.tiktok_video_id ||
      extractTikTokVideoId(video.video_url) ||
      (activePlayerVideo?.id === video.id ? resolvedTikTokId : '');
    if (video.source_type === 'tiktok' || isTikTokUrl(video.video_url)) {
      if (tiktokId) {
        return (
          <div className="learn-embed-frame tiktok-frame">
            <iframe
              key={tiktokId}
              src={`https://www.tiktok.com/embed/v2/${tiktokId}`}
              title={video.title}
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
            />
          </div>
        );
      }
      return (
        <div className="learn-player-fallback">
          <p>Video TikTok ini sedia ditonton di aplikasi atau laman rasmi TikTok.</p>
          <a
            href={video.video_url}
            target="_blank"
            rel="noopener noreferrer"
            className="learn-tiktok-btn"
          >
            Buka Video di TikTok ↗
          </a>
        </div>
      );
    }

    const ytEmbed = extractYouTubeEmbedUrl(video.video_url);
    if (ytEmbed) {
      return (
        <div className="learn-embed-frame">
          <iframe
            key={ytEmbed}
            src={ytEmbed}
            title={video.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      );
    }

    return (
      <div className="learn-native-video-wrap">
        <video
          key={video.video_url}
          className="learn-native-video"
          src={video.video_url}
          poster={video.thumbnail_url || undefined}
          controls
          playsInline
          preload="metadata"
        />
      </div>
    );
  };

  return (
    <div className="learn-page">
      {/* Hero Section */}
      <section className="learn-hero">
        <div className="learn-hero-inner">
          <div className="learn-hero-badge">🎓 Akademi Video Studio Noni Talam</div>
          <h1>Pusat Pembelajaran &amp; Update TikTok</h1>
          <p>
            Tonton video pembelajaran eksklusif yang dimuat naik terus oleh pihak Studio Noni
            Talam serta ikuti kemas kini terkini daripada halaman rasmi TikTok kami.
          </p>

          <div className="learn-hero-actions">
            <a
              href={`https://www.tiktok.com/@${primaryHandle}`}
              target="_blank"
              rel="noopener noreferrer"
              className="learn-tiktok-btn"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.17-2.89-.6-4.13-1.47V18c0 1.94-.66 3.82-1.88 5.32A8.91 8.91 0 0 1 13 27a9.15 9.15 0 0 1-5.18-1.55A9.13 9.13 0 0 1 4 20.25a9.13 9.13 0 0 1 3.82-7.2A8.91 8.91 0 0 1 13 11.5c.34 0 .68.02 1.02.07V15.7c-.34-.1-.7-.15-1.07-.15-2.51 0-4.55 2.04-4.55 4.55s2.04 4.55 4.55 4.55 4.55-2.04 4.55-4.55V6.62c0-2.2.01-4.4.02-6.6z" />
              </svg>
              Ikuti @{primaryHandle}
            </a>

            {studioHandle !== primaryHandle && (
              <a
                href={`https://www.tiktok.com/@${studioHandle}`}
                target="_blank"
                rel="noopener noreferrer"
                className="learn-secondary-btn"
              >
                Studio TikTok @{studioHandle} ↗
              </a>
            )}

            {isLiveNow && (
              <a
                href={liveLink}
                target="_blank"
                rel="noopener noreferrer"
                className="learn-live-banner-btn"
              >
                <span className="learn-live-pulse" />
                SEDANG LIVE SEKARANG — Tonton di TikTok ↗
              </a>
            )}
          </div>
        </div>
      </section>

      <div className="learn-container">
        {/* Active Theater Video Player */}
        {activePlayerVideo && (
          <section className="learn-theater-card" aria-label="Pemain Video Pembelajaran">
            <div className="learn-theater-player">{renderVideoPlayer(activePlayerVideo)}</div>
            <div className="learn-theater-info">
              <div className="learn-theater-tags">
                <span className="learn-cat-pill">{activePlayerVideo.category}</span>
                <span className="learn-source-pill">
                  {activePlayerVideo.source_type === 'tiktok'
                    ? 'TikTok'
                    : activePlayerVideo.source_type === 'upload'
                      ? 'Video Studio'
                      : 'Video Pautan'}
                </span>
                {activePlayerVideo.duration && (
                  <span className="learn-duration-pill">⏱ {activePlayerVideo.duration}</span>
                )}
              </div>
              <h2>{activePlayerVideo.title}</h2>
              <p>
                {activePlayerVideo.description ||
                  'Ikuti langkah demi langkah teknik pembuatan kuih talam warisan Studio Noni Talam.'}
              </p>
              <div className="learn-theater-links">
                {activePlayerVideo.source_type === 'tiktok' && (
                  <a
                    href={activePlayerVideo.video_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="learn-tiktok-btn small"
                  >
                    Buka di Aplikasi TikTok ↗
                  </a>
                )}
                <Link to="/" className="learn-book-studio-btn">
                  Tempah Kelas Studio Bersemuka →
                </Link>
              </div>
            </div>
          </section>
        )}

        {/* Filter & Search Bar */}
        <section className="learn-library-section">
          <div className="learn-library-header">
            <div>
              <h2>Koleksi Video Pembelajaran</h2>
              <p>
                Semua video dimuat naik oleh admin studio serta kemas kini daripada TikTok rasmi.
                {syncingTikTok ? ' (Menyemak kemas kini TikTok...)' : ''}
              </p>
            </div>
            <input
              type="search"
              className="learn-search-input"
              placeholder="Cari tajuk video atau topik..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Cari video pembelajaran"
            />
          </div>

          <div className="learn-filter-bar" role="tablist" aria-label="Kategori video">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat}
                className={`learn-filter-chip ${activeCategory === cat ? 'active' : ''}`}
                onClick={() => setActiveCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="learn-empty-box">
              <p>Memuatkan koleksi video pembelajaran...</p>
            </div>
          ) : filteredVideos.length === 0 ? (
            <div className="learn-empty-box">
              <span className="learn-empty-icon">🎬</span>
              <h3>Belum ada video dalam kategori ini</h3>
              <p>
                Admin boleh memuat naik video pembelajaran terus dari Panel Admin atau pautkan
                video TikTok baharu. Sementara itu, terokai suapan TikTok rasmi kami di bawah!
              </p>
            </div>
          ) : (
            <div className="learn-video-grid">
              {filteredVideos.map((vid) => {
                const isSelected = activePlayerVideo?.id === vid.id;
                return (
                  <article
                    key={vid.id}
                    className={`learn-video-card ${isSelected ? 'selected' : ''}`}
                  >
                    <button
                      type="button"
                      className="learn-thumb-btn"
                      onClick={() => {
                        setSelectedVideo(vid);
                        window.scrollTo({ top: 180, behavior: 'smooth' });
                      }}
                    >
                      {vid.thumbnail_url ? (
                        <img
                          src={vid.thumbnail_url}
                          alt={vid.title}
                          className="learn-thumb-img"
                          loading="lazy"
                        />
                      ) : (
                        <div className="learn-thumb-placeholder">
                          <img
                            src="/logo-noni-talam.jpg"
                            alt="Studio Noni Talam"
                            className="learn-thumb-logo"
                          />
                        </div>
                      )}
                      <span className="learn-play-badge">▶ Tonton</span>
                      {vid.duration && <span className="learn-time-badge">{vid.duration}</span>}
                      {vid.is_featured && <span className="learn-featured-badge">⭐ Pilihan</span>}
                    </button>

                    <div className="learn-card-body">
                      <div className="learn-card-meta">
                        <span className="learn-card-cat">{vid.category}</span>
                        <span className="learn-card-src">
                          {vid.source_type === 'tiktok'
                            ? 'TikTok'
                            : vid.source_type === 'upload'
                              ? 'Upload Studio'
                              : 'Video'}
                        </span>
                      </div>
                      <h3>{vid.title}</h3>
                      <p>
                        {vid.description ||
                          'Panduan pembelajaran rasmi daripada Studio Noni Talam.'}
                      </p>
                      <div className="learn-card-actions">
                        <button
                          type="button"
                          className="learn-watch-btn"
                          onClick={() => {
                            setSelectedVideo(vid);
                            window.scrollTo({ top: 180, behavior: 'smooth' });
                          }}
                        >
                          {isSelected ? 'Sedang Dimainkan' : 'Tonton Sekarang'}
                        </button>
                        {vid.source_type === 'tiktok' && (
                          <a
                            href={vid.video_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="learn-ext-link"
                            title="Buka di TikTok"
                          >
                            TikTok ↗
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Official Linked TikTok Feed Embeds */}
        <section className="learn-tiktok-feed-section">
          <div className="learn-tiktok-feed-header">
            <div>
              <span className="learn-tiktok-tag">📱 Pautan Rasmi TikTok Noni Talam</span>
              <h2>Kemas Kini Langsung dari Halaman TikTok</h2>
              <p>
                Setiap video baharu, tips dapur, dan siaran langsung daripada{' '}
                <strong>@{primaryHandle}</strong>
                {studioHandle && studioHandle !== primaryHandle
                  ? ` & @${studioHandle}`
                  : ''}{' '}
                dipaparkan terus di sini.
              </p>
            </div>
            <a
              href={`https://www.tiktok.com/@${primaryHandle}`}
              target="_blank"
              rel="noopener noreferrer"
              className="learn-tiktok-btn"
            >
              Lawati Profil @{primaryHandle} ↗
            </a>
          </div>

          <div className="learn-tiktok-embeds-grid">
            <div className="learn-tiktok-embed-card">
              <div className="learn-embed-card-top">
                <strong>@{primaryHandle}</strong>
                <span>Kedai &amp; Resipi Kuih</span>
              </div>
              <blockquote
                className="tiktok-embed"
                cite={`https://www.tiktok.com/@${primaryHandle}`}
                data-unique-id={primaryHandle}
                data-embed-type="creator"
                style={{ maxWidth: '100%', minWidth: '280px', margin: 0 }}
              >
                <section>
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    href={`https://www.tiktok.com/@${primaryHandle}?refer=creator_embed`}
                  >
                    @{primaryHandle}
                  </a>
                </section>
              </blockquote>
            </div>

            {studioHandle && studioHandle !== primaryHandle && (
              <div className="learn-tiktok-embed-card">
                <div className="learn-embed-card-top">
                  <strong>@{studioHandle}</strong>
                  <span>Studio &amp; Bengkel Kuih Talam</span>
                </div>
                <blockquote
                  className="tiktok-embed"
                  cite={`https://www.tiktok.com/@${studioHandle}`}
                  data-unique-id={studioHandle}
                  data-embed-type="creator"
                  style={{ maxWidth: '100%', minWidth: '280px', margin: 0 }}
                >
                  <section>
                    <a
                      target="_blank"
                      rel="noopener noreferrer"
                      href={`https://www.tiktok.com/@${studioHandle}?refer=creator_embed`}
                    >
                      @{studioHandle}
                    </a>
                  </section>
                </blockquote>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

export default Learn;
