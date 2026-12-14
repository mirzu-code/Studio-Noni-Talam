export const DEFAULT_TIKTOK_SETTINGS = {
  id: 'default',
  tiktok_handle: 'nonitalam',
  studio_tiktok_handle: 'studiononitalam',
  auto_sync_enabled: true,
  is_live: false,
  live_title: 'Siaran Live Studio Noni Talam!',
  live_url: 'https://www.tiktok.com/@nonitalam/live',
  live_started_at: null,
  last_synced_at: null,
};

export function normalizeTikTokHandle(input) {
  if (!input || typeof input !== 'string') return '';
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/tiktok\.com\/@([a-zA-Z0-9._]+)/i);
  const raw = urlMatch ? urlMatch[1] : trimmed.replace(/^@/, '');
  return raw.replace(/[^a-zA-Z0-9._]/g, '');
}

export function extractTikTokVideoId(url) {
  if (!url || typeof url !== 'string') return '';
  const match = url.match(/\/video\/(\d+)/i);
  return match ? match[1] : '';
}

export function extractYouTubeEmbedUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const match = url.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/i
  );
  return match ? `https://www.youtube.com/embed/${match[1]}` : '';
}

export function isTikTokUrl(url) {
  return Boolean(url && /^https?:\/\/(www\.|vm\.|vt\.)?tiktok\.com\//i.test(url.trim()));
}

export async function fetchTikTokOEmbed(videoUrl) {
  const cleanUrl = videoUrl.trim();
  // Try Vercel serverless proxy first, then direct TikTok oEmbed API
  const endpoints = [
    `/api/tiktok?url=${encodeURIComponent(cleanUrl)}`,
    `https://www.tiktok.com/oembed?url=${encodeURIComponent(cleanUrl)}`,
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint);
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const data = await res.json();
      return {
        title: data.title || '',
        authorName: data.authorName || data.author_name || '',
        thumbnailUrl: data.thumbnailUrl || data.thumbnail_url || '',
        videoId: data.videoId || data.embed_product_id || extractTikTokVideoId(cleanUrl),
      };
    } catch {
      // Try next endpoint
    }
  }
  return null;
}

export async function fetchTikTokProfileFeed(handle) {
  const cleanHandle = normalizeTikTokHandle(handle);
  if (!cleanHandle) return null;

  try {
    const res = await fetch(`/api/tiktok?handle=${encodeURIComponent(cleanHandle)}`);
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}
