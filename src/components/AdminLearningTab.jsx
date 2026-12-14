import React, { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import {
  DEFAULT_TIKTOK_SETTINGS,
  extractTikTokVideoId,
  fetchTikTokOEmbed,
  fetchTikTokProfileFeed,
  isTikTokUrl,
  normalizeTikTokHandle,
} from '../utils/tiktok';

const CATEGORY_OPTIONS = [
  'Asas Kuih Talam',
  'Teknik Kukusan',
  'Resipi Istimewa',
  'Tips Perniagaan',
  'TikTok Update',
];

const fieldStyle = {
  display: 'block',
  width: '100%',
  boxSizing: 'border-box',
  marginTop: '0.35rem',
  padding: '0.65rem 0.75rem',
  color: '#0F172A',
  font: 'inherit',
  background: '#FFFFFF',
  border: '1px solid #CBD5E1',
  borderRadius: '8px',
};

const labelStyle = {
  display: 'block',
  color: '#1E293B',
  fontSize: '0.86rem',
  fontWeight: 700,
};

const AdminLearningTab = () => {
  const [videos, setVideos] = useState([]);
  const [loadingVideos, setLoadingVideos] = useState(true);
  const [settings, setSettings] = useState(DEFAULT_TIKTOK_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncingTikTok, setSyncingTikTok] = useState(false);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });

  // Video upload / add draft
  const [uploadMode, setUploadMode] = useState('upload'); // 'upload' | 'tiktok' | 'url'
  const [videoFile, setVideoFile] = useState(null);
  const [draft, setDraft] = useState({
    title: '',
    description: '',
    category: 'Asas Kuih Talam',
    video_url: '',
    tiktok_video_id: '',
    thumbnail_url: '',
    duration: '',
    is_published: true,
    is_featured: false,
  });
  const [submittingVideo, setSubmittingVideo] = useState(false);
  const [fetchingOEmbed, setFetchingOEmbed] = useState(false);

  const showStatus = (type, text) => {
    setStatusMessage({ type, text });
  };

  useEffect(() => {
    let isMounted = true;

    const loadData = async () => {
      setLoadingVideos(true);
      try {
        const [{ data: vidData, error: vidErr }, { data: tikData, error: tikErr }] =
          await Promise.all([
            supabase
              .from('learning_videos')
              .select('*')
              .order('created_at', { ascending: false }),
            supabase
              .from('tiktok_settings')
              .select('*')
              .eq('id', 'default')
              .maybeSingle(),
          ]);

        if (!isMounted) return;

        if (vidErr) {
          showStatus(
            'error',
            `Jadual learning_videos belum sedia (${vidErr.message}). Sila jalankan migrasi SQL terbaru di Supabase.`
          );
        } else {
          setVideos(vidData || []);
        }

        if (!tikErr && tikData) {
          setSettings({ ...DEFAULT_TIKTOK_SETTINGS, ...tikData });
        }
      } catch (err) {
        if (isMounted) {
          showStatus('error', `Gagal memuatkan data pembelajaran: ${err.message}`);
        }
      } finally {
        if (isMounted) setLoadingVideos(false);
      }
    };

    loadData();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleSaveTikTokSettings = async (overrideSettings) => {
    const next = overrideSettings || settings;
    const primary = normalizeTikTokHandle(next.tiktok_handle) || 'nonitalam';
    const studio = normalizeTikTokHandle(next.studio_tiktok_handle) || 'studiononitalam';
    const liveUrl = next.live_url?.trim() || `https://www.tiktok.com/@${primary}/live`;

    const payload = {
      id: 'default',
      tiktok_handle: primary,
      studio_tiktok_handle: studio,
      auto_sync_enabled: Boolean(next.auto_sync_enabled),
      is_live: Boolean(next.is_live),
      live_title: next.live_title?.trim() || `Siaran Live @${primary}`,
      live_url: liveUrl,
      live_started_at: next.is_live
        ? next.live_started_at || new Date().toISOString()
        : null,
      last_synced_at: next.last_synced_at || null,
      updated_at: new Date().toISOString(),
    };

    setSavingSettings(true);
    try {
      const { data, error } = await supabase
        .from('tiktok_settings')
        .upsert(payload, { onConflict: 'id' })
        .select()
        .single();

      if (error) throw error;
      setSettings({ ...DEFAULT_TIKTOK_SETTINGS, ...data });
      showStatus(
        'success',
        payload.is_live
          ? 'Tetapan disimpan & Pop-up LIVE sedang dipaparkan kepada semua pelawat!'
          : 'Tetapan halaman TikTok berjaya disimpan.'
      );
    } catch (err) {
      showStatus('error', `Gagal menyimpan tetapan TikTok: ${err.message}`);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleLiveNow = async () => {
    const nextLive = !settings.is_live;
    const primary = normalizeTikTokHandle(settings.tiktok_handle) || 'nonitalam';
    const updated = {
      ...settings,
      is_live: nextLive,
      live_url: settings.live_url?.trim() || `https://www.tiktok.com/@${primary}/live`,
      live_started_at: nextLive ? new Date().toISOString() : null,
    };
    await handleSaveTikTokSettings(updated);
  };

  const handleSyncFromTikTok = async () => {
    const handles = Array.from(
      new Set(
        [
          normalizeTikTokHandle(settings.tiktok_handle) || 'nonitalam',
          normalizeTikTokHandle(settings.studio_tiktok_handle),
        ].filter(Boolean)
      )
    );

    setSyncingTikTok(true);
    setStatusMessage({ type: '', text: '' });

    try {
      let importedCount = 0;
      let liveDetected = null;
      let anyFeedAvailable = false;

      const existingIds = new Set(
        videos.map((v) => v.tiktok_video_id || extractTikTokVideoId(v.video_url)).filter(Boolean)
      );

      for (const handle of handles) {
        const res = await fetchTikTokProfileFeed(handle);
        if (!res) continue;

        if (res.live?.isLive && !liveDetected) {
          liveDetected = { ...res.live, handle };
        }

        if (res.feedAvailable && Array.isArray(res.videos)) {
          anyFeedAvailable = true;
          const newItems = res.videos.filter(
            (item) => item.tiktokVideoId && !existingIds.has(item.tiktokVideoId)
          );

          if (newItems.length > 0) {
            const rowsToInsert = newItems.map((item) => ({
              title: item.title.slice(0, 140),
              description: item.description || `Video daripada TikTok @${handle}`,
              category: 'TikTok Update',
              source_type: 'tiktok',
              video_url: item.videoUrl,
              tiktok_video_id: item.tiktokVideoId,
              thumbnail_url: item.thumbnailUrl || '',
              duration: item.duration || '',
              is_published: true,
              is_featured: false,
            }));

            const { data: inserted, error: insertErr } = await supabase
              .from('learning_videos')
              .insert(rowsToInsert)
              .select();

            if (!insertErr && Array.isArray(inserted)) {
              importedCount += inserted.length;
              setVideos((prev) => [...inserted, ...prev]);
              inserted.forEach((v) => existingIds.add(v.tiktok_video_id));
            }
          }
        }
      }

      if (liveDetected && !settings.is_live) {
        await handleSaveTikTokSettings({
          ...settings,
          is_live: true,
          live_title: liveDetected.liveTitle || `Siaran Live @${liveDetected.handle}`,
          live_url: liveDetected.liveUrl,
          live_started_at: new Date().toISOString(),
          last_synced_at: new Date().toISOString(),
        });
      } else {
        await supabase
          .from('tiktok_settings')
          .update({ last_synced_at: new Date().toISOString() })
          .eq('id', 'default');
      }

      if (importedCount > 0) {
        showStatus('success', `Berjaya mengimport ${importedCount} video baharu daripada TikTok!`);
      } else if (anyFeedAvailable) {
        showStatus('success', 'Tiada video baharu ditemui — semua video TikTok terkini sudah berada dalam laman.');
      } else {
        showStatus(
          'info',
          'Widget profil TikTok telah dipautkan di halaman Learn. Untuk menambah video TikTok khusus ke senarai pilihan, tampal pautan video TikTok di borang di bawah.'
        );
      }
    } catch (err) {
      showStatus('error', `Sync TikTok tidak berjaya: ${err.message}`);
    } finally {
      setSyncingTikTok(false);
    }
  };

  const handleFetchOEmbed = async (urlToCheck) => {
    const targetUrl = (urlToCheck || draft.video_url).trim();
    if (!isTikTokUrl(targetUrl)) {
      showStatus('error', 'Sila masukkan pautan video TikTok yang sah (contoh: https://www.tiktok.com/@nonitalam/video/...).');
      return;
    }

    setFetchingOEmbed(true);
    const meta = await fetchTikTokOEmbed(targetUrl);
    setFetchingOEmbed(false);

    if (meta) {
      setDraft((prev) => ({
        ...prev,
        title: prev.title || meta.title || `Video TikTok ${meta.authorName || '@nonitalam'}`,
        thumbnail_url: prev.thumbnail_url || meta.thumbnailUrl || '',
        tiktok_video_id: prev.tiktok_video_id || meta.videoId || extractTikTokVideoId(targetUrl),
        category: prev.category === 'Asas Kuih Talam' ? 'TikTok Update' : prev.category,
      }));
      showStatus('success', 'Maklumat video TikTok berjaya diambil.');
    } else {
      showStatus('info', 'Tidak dapat menarik tajuk automatik daripada pautan ini. Sila isi tajuk video secara manual.');
    }
  };

  const handleSubmitVideo = async (e) => {
    e.preventDefault();
    setStatusMessage({ type: '', text: '' });

    if (!draft.title.trim()) {
      showStatus('error', 'Sila masukkan tajuk video pembelajaran.');
      return;
    }

    setSubmittingVideo(true);
    try {
      let finalVideoUrl = draft.video_url.trim();
      let finalThumbnailUrl = draft.thumbnail_url.trim();
      let finalTitle = draft.title.trim();
      let tiktokVideoId = draft.tiktok_video_id?.trim() || '';

      if (uploadMode === 'upload') {
        if (!videoFile) {
          showStatus('error', 'Sila pilih fail video (.mp4, .webm, .mov) untuk dimuat naik.');
          setSubmittingVideo(false);
          return;
        }

        const ext = videoFile.name.split('.').pop()?.toLowerCase() || 'mp4';
        const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const storagePath = `videos/${safeName}`;

        const { error: uploadErr } = await supabase.storage
          .from('learning-videos')
          .upload(storagePath, videoFile, {
            cacheControl: '3600',
            upsert: false,
          });

        if (uploadErr) {
          throw new Error(
            `Muat naik fail gagal (${uploadErr.message}). Pastikan bucket Storage "learning-videos" telah dicipta melalui SQL migrasi.`
          );
        }

        const { data: pubData } = supabase.storage
          .from('learning-videos')
          .getPublicUrl(storagePath);

        finalVideoUrl = pubData?.publicUrl || '';
      } else {
        if (!finalVideoUrl) {
          showStatus('error', 'Sila masukkan pautan video.');
          setSubmittingVideo(false);
          return;
        }

        if (uploadMode === 'tiktok' || isTikTokUrl(finalVideoUrl)) {
          tiktokVideoId = extractTikTokVideoId(finalVideoUrl);
          const meta = await fetchTikTokOEmbed(finalVideoUrl);
          if (meta) {
            if (!finalThumbnailUrl) finalThumbnailUrl = meta.thumbnailUrl || '';
            tiktokVideoId = draft.tiktok_video_id?.trim() || tiktokVideoId || meta.videoId || '';
            if (!finalTitle) finalTitle = meta.title || 'Video TikTok Noni Talam';
          }
        }
      }

      const sourceType =
        uploadMode === 'upload'
          ? 'upload'
          : uploadMode === 'tiktok' || isTikTokUrl(finalVideoUrl)
            ? 'tiktok'
            : 'url';

      const { data: inserted, error: insertErr } = await supabase
        .from('learning_videos')
        .insert({
          title: finalTitle,
          description: draft.description.trim(),
          category: draft.category,
          source_type: sourceType,
          video_url: finalVideoUrl,
          tiktok_video_id: tiktokVideoId,
          thumbnail_url: finalThumbnailUrl,
          duration: draft.duration.trim(),
          is_published: draft.is_published,
          is_featured: draft.is_featured,
        })
        .select()
        .single();

      if (insertErr) throw insertErr;

      setVideos((prev) => [inserted, ...prev]);
      setDraft({
        title: '',
        description: '',
        category: 'Asas Kuih Talam',
        video_url: '',
        tiktok_video_id: '',
        thumbnail_url: '',
        duration: '',
        is_published: true,
        is_featured: false,
      });
      setVideoFile(null);
      showStatus('success', `Video "${inserted.title}" berjaya ditambah ke halaman Learn!`);
    } catch (err) {
      showStatus('error', err.message || 'Gagal menyimpan video pembelajaran.');
    } finally {
      setSubmittingVideo(false);
    }
  };

  const handleToggleField = async (video, field) => {
    const nextVal = !video[field];
    try {
      const { error } = await supabase
        .from('learning_videos')
        .update({ [field]: nextVal })
        .eq('id', video.id);

      if (error) throw error;
      setVideos((prev) =>
        prev.map((v) => (v.id === video.id ? { ...v, [field]: nextVal } : v))
      );
    } catch (err) {
      showStatus('error', `Gagal mengemas kini video: ${err.message}`);
    }
  };

  const handleDeleteVideo = async (video) => {
    if (!window.confirm(`Padam video "${video.title}"?`)) return;
    try {
      const { error } = await supabase
        .from('learning_videos')
        .delete()
        .eq('id', video.id);

      if (error) throw error;
      setVideos((prev) => prev.filter((v) => v.id !== video.id));
      showStatus('success', `Video "${video.title}" telah dipadam.`);
    } catch (err) {
      showStatus('error', `Gagal memadam video: ${err.message}`);
    }
  };

  return (
    <div style={{ display: 'grid', gap: '2rem' }}>
      {statusMessage.text && (
        <div
          role="status"
          style={{
            padding: '0.85rem 1rem',
            borderRadius: '10px',
            fontWeight: 600,
            fontSize: '0.9rem',
            background:
              statusMessage.type === 'error'
                ? '#FEF2F2'
                : statusMessage.type === 'info'
                  ? '#EFF6FF'
                  : '#ECFDF5',
            color:
              statusMessage.type === 'error'
                ? '#991B1B'
                : statusMessage.type === 'info'
                  ? '#1E40AF'
                  : '#065F46',
            border:
              statusMessage.type === 'error'
                ? '1px solid #FECACA'
                : statusMessage.type === 'info'
                  ? '1px solid #BFDBFE'
                  : '1px solid #A7F3D0',
          }}
        >
          {statusMessage.text}
        </div>
      )}

      {/* 1. TikTok Page Link & Live Pop-up Control */}
      <section
        style={{
          padding: '1.5rem',
          borderRadius: '14px',
          background: '#0F172A',
          color: '#F8FAFC',
          border: '2px solid #D4AF37',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '1rem',
            marginBottom: '1.25rem',
          }}
        >
          <div>
            <h3 style={{ margin: 0, color: '#FDE68A', fontSize: '1.2rem' }}>
              📱 Pautan Halaman TikTok &amp; Kawalan Siaran LIVE
            </h3>
            <p style={{ margin: '0.35rem 0 0', color: '#CBD5E1', fontSize: '0.88rem' }}>
              Pautkan akaun TikTok Noni Talam supaya kemas kini dipaparkan di laman web. Apabila LIVE
              diaktifkan atau dikesan, pop-up akan terus muncul kepada semua pelawat.
            </p>
          </div>

          <button
            type="button"
            onClick={handleToggleLiveNow}
            disabled={savingSettings}
            style={{
              padding: '0.7rem 1.2rem',
              borderRadius: '10px',
              border: settings.is_live ? '2px solid #FDE047' : '1px solid #FCA5A5',
              background: settings.is_live ? '#DC2626' : '#1E293B',
              color: '#FFFFFF',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {settings.is_live ? '🔴 LIVE AKTIF (Klik untuk Tamatkan)' : '▶ Aktifkan Pop-up LIVE Sekarang'}
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '1rem',
            marginBottom: '1rem',
          }}
        >
          <label style={{ ...labelStyle, color: '#E2E8F0' }}>
            Username TikTok Utama (Kedai / Resipi)
            <input
              style={fieldStyle}
              value={settings.tiktok_handle}
              onChange={(e) => setSettings((s) => ({ ...s, tiktok_handle: e.target.value }))}
              placeholder="nonitalam"
            />
          </label>

          <label style={{ ...labelStyle, color: '#E2E8F0' }}>
            Username TikTok Studio (Bengkel)
            <input
              style={fieldStyle}
              value={settings.studio_tiktok_handle}
              onChange={(e) =>
                setSettings((s) => ({ ...s, studio_tiktok_handle: e.target.value }))
              }
              placeholder="studiononitalam"
            />
          </label>

          <label style={{ ...labelStyle, color: '#E2E8F0' }}>
            Tajuk Pop-up Siaran LIVE
            <input
              style={fieldStyle}
              value={settings.live_title}
              onChange={(e) => setSettings((s) => ({ ...s, live_title: e.target.value }))}
              placeholder="Siaran Live Studio Noni Talam!"
            />
          </label>

          <label style={{ ...labelStyle, color: '#E2E8F0' }}>
            Pautan Siaran LIVE TikTok
            <input
              style={fieldStyle}
              value={settings.live_url}
              onChange={(e) => setSettings((s) => ({ ...s, live_url: e.target.value }))}
              placeholder="https://www.tiktok.com/@nonitalam/live"
            />
          </label>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.85rem',
          }}
        >
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              fontSize: '0.88rem',
              color: '#E2E8F0',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(settings.auto_sync_enabled)}
              onChange={(e) =>
                setSettings((s) => ({ ...s, auto_sync_enabled: e.target.checked }))
              }
            />
            Semak kemas kini &amp; status LIVE TikTok secara automatik
          </label>

          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleSyncFromTikTok}
              disabled={syncingTikTok}
              style={{
                padding: '0.65rem 1.1rem',
                borderRadius: '8px',
                border: '1px solid #10B981',
                background: '#064E3B',
                color: '#ECFDF5',
                fontWeight: 700,
                cursor: syncingTikTok ? 'wait' : 'pointer',
              }}
            >
              {syncingTikTok ? 'Menyegerakkan...' : '🔄 Sync Video TikTok Sekarang'}
            </button>
            <button
              type="button"
              onClick={() => handleSaveTikTokSettings()}
              disabled={savingSettings}
              style={{
                padding: '0.65rem 1.2rem',
                borderRadius: '8px',
                border: 'none',
                background: '#D4AF37',
                color: '#0F172A',
                fontWeight: 800,
                cursor: savingSettings ? 'wait' : 'pointer',
              }}
            >
              {savingSettings ? 'Menyimpan...' : 'Simpan Tetapan TikTok'}
            </button>
          </div>
        </div>
      </section>

      {/* 2. Upload / Add Learning Video Form */}
      <section
        style={{
          padding: '1.5rem',
          borderRadius: '14px',
          background: '#F8FAFC',
          border: '1px solid #E2E8F0',
        }}
      >
        <h3 style={{ margin: '0 0 0.35rem', color: '#064E3B' }}>
          🎥 Muat Naik Video Pembelajaran Baharu
        </h3>
        <p style={{ margin: '0 0 1.25rem', color: '#64748B', fontSize: '0.88rem' }}>
          Pilih muat naik fail video terus daripada peranti anda atau pautkan video TikTok / URL
          video untuk dipaparkan di halaman Learn.
        </p>

        <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
          {[
            { id: 'upload', label: '📤 Muat Naik Fail Video (MP4/MOV)' },
            { id: 'tiktok', label: '🎵 Pautan Video TikTok' },
            { id: 'url', label: '🔗 Pautan URL Video / YouTube' },
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setUploadMode(mode.id)}
              style={{
                padding: '0.55rem 1rem',
                borderRadius: '8px',
                border: uploadMode === mode.id ? '1.5px solid #047857' : '1px solid #CBD5E1',
                background: uploadMode === mode.id ? '#ECFDF5' : '#FFFFFF',
                color: uploadMode === mode.id ? '#047857' : '#475569',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: 'pointer',
              }}
            >
              {mode.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmitVideo} style={{ display: 'grid', gap: '1rem' }}>
          {uploadMode === 'upload' ? (
            <label style={labelStyle}>
              Fail Video Pembelajaran (.mp4, .webm, .mov)
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/*"
                onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                style={{ ...fieldStyle, background: '#FFFFFF' }}
                required
              />
            </label>
          ) : (
            <div style={{ display: 'grid', gap: '0.6rem' }}>
              <label style={labelStyle}>
                {uploadMode === 'tiktok'
                  ? 'Pautan Video TikTok (contoh: https://www.tiktok.com/@nonitalam/video/...)'
                  : 'Pautan URL Video (MP4 atau YouTube)'}
                <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
                  <input
                    type="url"
                    style={{ ...fieldStyle, marginTop: 0, flex: 1, minWidth: '240px' }}
                    value={draft.video_url}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        video_url: e.target.value,
                        tiktok_video_id: '',
                      }))
                    }
                    placeholder={
                      uploadMode === 'tiktok'
                        ? 'https://www.tiktok.com/@nonitalam/video/...'
                        : 'https://...'
                    }
                    required
                  />
                  {uploadMode === 'tiktok' && (
                    <button
                      type="button"
                      onClick={() => handleFetchOEmbed(draft.video_url)}
                      disabled={fetchingOEmbed}
                      style={{
                        padding: '0.65rem 1rem',
                        borderRadius: '8px',
                        border: 'none',
                        background: '#0F172A',
                        color: '#FFFFFF',
                        fontWeight: 700,
                        cursor: fetchingOEmbed ? 'wait' : 'pointer',
                      }}
                    >
                      {fetchingOEmbed ? 'Mengambil...' : 'Ambil Info TikTok'}
                    </button>
                  )}
                </div>
              </label>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '1rem',
            }}
          >
            <label style={labelStyle}>
              Tajuk Video
              <input
                style={fieldStyle}
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                placeholder="Contoh: Teknik Kukusan Talam Pandan Licin"
                required
              />
            </label>

            <label style={labelStyle}>
              Kategori
              <select
                style={fieldStyle}
                value={draft.category}
                onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
              >
                {CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>

            <label style={labelStyle}>
              Durasi (Pilihan)
              <input
                style={fieldStyle}
                value={draft.duration}
                onChange={(e) => setDraft((d) => ({ ...d, duration: e.target.value }))}
                placeholder="Contoh: 08:45"
              />
            </label>

            <label style={labelStyle}>
              URL Thumbnail / Gambar Muka (Pilihan)
              <input
                type="url"
                style={fieldStyle}
                value={draft.thumbnail_url}
                onChange={(e) => setDraft((d) => ({ ...d, thumbnail_url: e.target.value }))}
                placeholder="https://..."
              />
            </label>
          </div>

          <label style={labelStyle}>
            Penerangan Pembelajaran
            <textarea
              style={{ ...fieldStyle, minHeight: '78px', resize: 'vertical' }}
              value={draft.description}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
              placeholder="Terangkan apa yang pelajar akan pelajari dalam video ini..."
            />
          </label>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.25rem', alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={draft.is_published}
                onChange={(e) => setDraft((d) => ({ ...d, is_published: e.target.checked }))}
              />
              Terbitkan terus ke halaman Learn
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={draft.is_featured}
                onChange={(e) => setDraft((d) => ({ ...d, is_featured: e.target.checked }))}
              />
              Jadikan Video Pilihan (Featured)
            </label>
          </div>

          <div>
            <button
              type="submit"
              disabled={submittingVideo}
              style={{
                padding: '0.75rem 1.4rem',
                borderRadius: '10px',
                border: 'none',
                background: '#047857',
                color: '#FFFFFF',
                fontWeight: 700,
                fontSize: '0.94rem',
                cursor: submittingVideo ? 'wait' : 'pointer',
              }}
            >
              {submittingVideo ? 'Memuat naik & Menyimpan...' : 'Simpan & Siarkan Video'}
            </button>
          </div>
        </form>
      </section>

      {/* 3. Uploaded & Linked Videos List */}
      <section>
        <h3 style={{ margin: '0 0 1rem', color: '#0F172A' }}>
          Senarai Video Pembelajaran ({videos.length})
        </h3>
        {loadingVideos ? (
          <p style={{ color: '#64748B' }}>Memuatkan senarai video...</p>
        ) : videos.length === 0 ? (
          <p style={{ color: '#64748B' }}>
            Belum ada video pembelajaran dimuat naik. Gunakan borang di atas untuk memuat naik video
            pertama atau sync dari TikTok.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: '0.85rem' }}>
            {videos.map((vid) => (
              <div
                key={vid.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '1rem',
                  padding: '1rem 1.15rem',
                  background: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '12px',
                }}
              >
                <div style={{ flex: '1 1 280px' }}>
                  <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: '999px',
                        background: vid.is_published ? '#ECFDF5' : '#F1F5F9',
                        color: vid.is_published ? '#047857' : '#64748B',
                      }}
                    >
                      {vid.is_published ? 'DITERBITKAN' : 'DRAF'}
                    </span>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: '999px',
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                      }}
                    >
                      {vid.category}
                    </span>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: '999px',
                        background: '#0F172A',
                        color: '#FDE68A',
                      }}
                    >
                      {vid.source_type === 'tiktok'
                        ? 'TikTok'
                        : vid.source_type === 'upload'
                          ? 'Upload Fail'
                          : 'Pautan URL'}
                    </span>
                    {vid.is_featured && (
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: '#FEF9C3',
                          color: '#854D0E',
                        }}
                      >
                        ⭐ Pilihan
                      </span>
                    )}
                  </div>
                  <strong style={{ color: '#0F172A', fontSize: '1rem' }}>{vid.title}</strong>
                  {vid.description && (
                    <p style={{ margin: '0.25rem 0 0', color: '#64748B', fontSize: '0.84rem' }}>
                      {vid.description}
                    </p>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => handleToggleField(vid, 'is_featured')}
                    style={{
                      padding: '0.45rem 0.75rem',
                      borderRadius: '8px',
                      border: '1px solid #FDE047',
                      background: vid.is_featured ? '#FEF9C3' : '#FFFFFF',
                      color: '#854D0E',
                      fontWeight: 600,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                    }}
                  >
                    {vid.is_featured ? '⭐ Nyahpilih' : '☆ Jadikan Pilihan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleField(vid, 'is_published')}
                    style={{
                      padding: '0.45rem 0.75rem',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                      color: '#334155',
                      fontWeight: 600,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                    }}
                  >
                    {vid.is_published ? 'Sembunyikan' : 'Terbitkan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteVideo(vid)}
                    style={{
                      padding: '0.45rem 0.75rem',
                      borderRadius: '8px',
                      border: '1px solid #FECACA',
                      background: '#FEF2F2',
                      color: '#991B1B',
                      fontWeight: 600,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                    }}
                  >
                    Padam
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export default AdminLearningTab;
