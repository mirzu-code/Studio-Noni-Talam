import React, { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import {
  DEFAULT_TIKTOK_SETTINGS,
  fetchTikTokProfileFeed,
  normalizeTikTokHandle,
} from '../utils/tiktok';
import './TikTokLivePopup.css';

const DISMISS_KEY_PREFIX = 'noni_talam_live_dismissed_';

const TikTokLivePopup = () => {
  const [settings, setSettings] = useState(DEFAULT_TIKTOK_SETTINGS);
  const [detectedLive, setDetectedLive] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const activeHandle = normalizeTikTokHandle(settings.tiktok_handle) || 'nonitalam';
  const studioHandle = normalizeTikTokHandle(settings.studio_tiktok_handle) || 'studiononitalam';

  const isLiveActive = Boolean(settings.is_live || detectedLive?.isLive);
  const liveHandle = detectedLive?.handle || activeHandle;
  const liveTitle =
    (settings.is_live && settings.live_title) ||
    detectedLive?.liveTitle ||
    `Siaran Live @${liveHandle}`;
  const liveUrl =
    (settings.is_live && settings.live_url) ||
    detectedLive?.liveUrl ||
    `https://www.tiktok.com/@${liveHandle}/live`;
  const sessionToken =
    settings.live_started_at ||
    detectedLive?.detectedAt ||
    (settings.is_live ? `manual-${liveUrl}-${liveTitle}` : '');

  useEffect(() => {
    let isMounted = true;

    const loadSettings = async () => {
      try {
        const { data, error } = await supabase
          .from('tiktok_settings')
          .select('*')
          .eq('id', 'default')
          .maybeSingle();

        if (!error && data && isMounted) {
          setSettings({ ...DEFAULT_TIKTOK_SETTINGS, ...data });
        }
      } catch {
        // Ignore if table not yet migrated
      }
    };

    loadSettings();

    const channel = supabase
      .channel('public:tiktok_settings_live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tiktok_settings' },
        (payload) => {
          if (payload.new && isMounted) {
            setSettings({ ...DEFAULT_TIKTOK_SETTINGS, ...payload.new });
          }
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      supabase.removeChannel(channel);
    };
  }, []);

  // Periodically check TikTok Live status via /api/tiktok when auto-sync is enabled
  useEffect(() => {
    if (!settings.auto_sync_enabled) {
      setDetectedLive(null);
      return undefined;
    }

    let isMounted = true;

    const checkLive = async () => {
      const handlesToCheck = [activeHandle];
      if (studioHandle && studioHandle !== activeHandle) {
        handlesToCheck.push(studioHandle);
      }

      for (const handle of handlesToCheck) {
        const feed = await fetchTikTokProfileFeed(handle);
        if (!isMounted) return;
        if (feed?.live?.isLive) {
          setDetectedLive({
            isLive: true,
            handle,
            liveTitle: feed.live.liveTitle || `Siaran Live @${handle}`,
            liveUrl: feed.live.liveUrl || `https://www.tiktok.com/@${handle}/live`,
            viewerCount: feed.live.viewerCount || null,
            coverUrl: feed.live.coverUrl || '',
            detectedAt: new Date().toISOString().slice(0, 13), // hourly key
          });
          return;
        }
      }

      if (isMounted) {
        setDetectedLive(null);
      }
    };

    checkLive();
    const intervalId = setInterval(checkLive, 60000);

    return () => {
      isMounted = false;
      clearInterval(intervalId);
    };
  }, [activeHandle, studioHandle, settings.auto_sync_enabled]);

  // Automatically pop up whenever Live becomes active and hasn't been dismissed for this session
  useEffect(() => {
    if (!isLiveActive) {
      setIsModalOpen(false);
      return;
    }
    const dismissKey = `${DISMISS_KEY_PREFIX}${sessionToken || 'active'}`;
    try {
      const dismissed = sessionStorage.getItem(dismissKey);
      if (!dismissed) {
        setIsModalOpen(true);
      }
    } catch {
      setIsModalOpen(true);
    }
  }, [isLiveActive, sessionToken]);

  const handleDismiss = () => {
    setIsModalOpen(false);
    const dismissKey = `${DISMISS_KEY_PREFIX}${sessionToken || 'active'}`;
    try {
      sessionStorage.setItem(dismissKey, '1');
    } catch {
      // Ignore storage errors
    }
  };

  if (!isLiveActive) {
    return null;
  }

  return (
    <>
      {!isModalOpen && (
        <button
          type="button"
          className="live-floating-pill"
          onClick={() => setIsModalOpen(true)}
          aria-label="Buka notifikasi Siaran Live TikTok"
        >
          <span className="live-dot" />
          <span>TIKTOK LIVE SEKARANG</span>
        </button>
      )}

      {isModalOpen && (
        <div
          className="live-popup-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tiktok-live-popup-title"
        >
          <div className="live-popup-card">
            <button
              type="button"
              className="live-popup-close"
              onClick={handleDismiss}
              aria-label="Tutup pop-up live"
            >
              ×
            </button>

            <div className="live-popup-badge">
              <span className="live-dot" />
              <span>SEDANG LIVE DI TIKTOK</span>
            </div>

            <div className="live-popup-brand">
              <img
                src="/logo-noni-talam.jpg"
                alt="Noni Talam"
                className="live-popup-logo"
              />
            </div>

            <h2 id="tiktok-live-popup-title">{liveTitle}</h2>
            <p className="live-popup-subtitle">
              Akaun rasmi <strong>@{liveHandle}</strong> sedang bersiaran langsung sekarang.
              Jom sertai sesi pembelajaran & soal jawab terus di TikTok!
            </p>

            {detectedLive?.viewerCount && (
              <p className="live-popup-viewers">
                👀 {detectedLive.viewerCount} penonton sedang menonton
              </p>
            )}

            <div className="live-popup-actions">
              <a
                href={liveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="live-popup-watch-btn"
              >
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                  <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.17-2.89-.6-4.13-1.47V18c0 1.94-.66 3.82-1.88 5.32A8.91 8.91 0 0 1 13 27a9.15 9.15 0 0 1-5.18-1.55A9.13 9.13 0 0 1 4 20.25a9.13 9.13 0 0 1 3.82-7.2A8.91 8.91 0 0 1 13 11.5c.34 0 .68.02 1.02.07V15.7c-.34-.1-.7-.15-1.07-.15-2.51 0-4.55 2.04-4.55 4.55s2.04 4.55 4.55 4.55 4.55-2.04 4.55-4.55V6.62c0-2.2.01-4.4.02-6.6z" />
                </svg>
                Tonton Live di TikTok ↗
              </a>
              <button
                type="button"
                className="live-popup-later-btn"
                onClick={handleDismiss}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default TikTokLivePopup;
