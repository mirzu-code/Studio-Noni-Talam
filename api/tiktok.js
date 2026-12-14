const REQUEST_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9,ms;q=0.8',
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
};

function sanitizeHandle(rawHandle) {
  if (!rawHandle || typeof rawHandle !== 'string') return '';
  const trimmed = rawHandle.trim();
  const urlMatch = trimmed.match(/tiktok\.com\/@([a-zA-Z0-9._]+)/i);
  const candidate = urlMatch ? urlMatch[1] : trimmed.replace(/^@/, '');
  return /^[a-zA-Z0-9._]{1,64}$/.test(candidate) ? candidate : '';
}

function extractUniversalJson(html) {
  const universalMatch = html.match(
    /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i
  );
  if (universalMatch?.[1]) {
    try {
      return JSON.parse(universalMatch[1]);
    } catch {
      return null;
    }
  }
  const sigiMatch = html.match(
    /<script[^>]*id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/i
  );
  if (sigiMatch?.[1]) {
    try {
      return JSON.parse(sigiMatch[1]);
    } catch {
      return null;
    }
  }
  return null;
}

async function checkTikTokLiveStatus(handle) {
  try {
    const apiUrl = `https://www.tiktok.com/api-live/user/room/?aid=1988&uniqueId=${encodeURIComponent(handle)}&sourceType=54`;
    const apiRes = await fetch(apiUrl, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(7000),
    });

    if (apiRes.ok) {
      const json = await apiRes.json().catch(() => null);
      const room = json?.data?.liveRoom || json?.data?.user?.roomData || json?.data;
      const roomStatus = Number(room?.status);
      const roomId = room?.roomId || json?.data?.user?.roomId;
      const isLive = roomStatus === 2 || (Boolean(roomId) && roomStatus !== 4);

      if (isLive) {
        return {
          checked: true,
          isLive: true,
          liveTitle: room?.title || `Siaran Live @${handle}`,
          liveUrl: `https://www.tiktok.com/@${handle}/live`,
          viewerCount: room?.userCount || room?.liveRoomStats?.userCount || null,
          coverUrl: room?.coverUrl || room?.squareCoverImg || '',
        };
      }
      if (json && typeof json === 'object' && ('statusCode' in json || 'data' in json)) {
        return {
          checked: true,
          isLive: false,
          liveTitle: '',
          liveUrl: `https://www.tiktok.com/@${handle}/live`,
        };
      }
    }
  } catch {
    // Fall back to live page HTML inspection below
  }

  try {
    const liveUrl = `https://www.tiktok.com/@${handle}/live`;
    const pageRes = await fetch(liveUrl, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(7000),
    });
    if (!pageRes.ok) {
      return { checked: false, isLive: false, liveUrl };
    }
    const html = await pageRes.text();
    const data = extractUniversalJson(html);
    const liveScope = data?.__DEFAULT_SCOPE__?.['webapp.live-detail'] || data?.LiveRoom;
    const roomInfo = liveScope?.liveRoomInfo || liveScope?.roomInfo;
    const isLive = Number(roomInfo?.status) === 2;

    return {
      checked: Boolean(data),
      isLive,
      liveTitle: roomInfo?.title || (isLive ? `Siaran Live @${handle}` : ''),
      liveUrl,
      coverUrl: roomInfo?.coverUrl || '',
    };
  } catch {
    return {
      checked: false,
      isLive: false,
      liveUrl: `https://www.tiktok.com/@${handle}/live`,
    };
  }
}

async function fetchProfileVideos(handle) {
  try {
    const profileUrl = `https://www.tiktok.com/@${handle}`;
    const res = await fetch(profileUrl, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { feedAvailable: false, videos: [], profile: null };
    }

    const html = await res.text();
    const data = extractUniversalJson(html);
    if (!data) {
      return { feedAvailable: false, videos: [], profile: null };
    }

    const userDetail = data?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo;
    const itemModule = data?.ItemModule || data?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo;
    const rawItems = Array.isArray(data?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.itemList)
      ? data.__DEFAULT_SCOPE__['webapp.user-detail'].itemList
      : itemModule && typeof itemModule === 'object'
        ? Object.values(itemModule)
        : [];

    const videos = rawItems
      .filter((item) => item && item.id)
      .slice(0, 12)
      .map((item) => ({
        id: String(item.id),
        title: item.desc?.trim() || `Video TikTok @${handle}`,
        description: item.desc?.trim() || '',
        videoUrl: `https://www.tiktok.com/@${handle}/video/${item.id}`,
        tiktokVideoId: String(item.id),
        thumbnailUrl: item.video?.cover || item.video?.originCover || '',
        duration: item.video?.duration ? `${item.video.duration}s` : '',
        createdAt: item.createTime ? new Date(Number(item.createTime) * 1000).toISOString() : null,
      }));

    return {
      feedAvailable: videos.length > 0,
      videos,
      profile: userDetail?.user
        ? {
            nickname: userDetail.user.nickname || handle,
            uniqueId: userDetail.user.uniqueId || handle,
            avatar: userDetail.user.avatarThumb || '',
            signature: userDetail.user.signature || '',
          }
        : null,
    };
  } catch {
    return { feedAvailable: false, videos: [], profile: null };
  }
}

async function fetchTikTokOEmbed(videoUrl) {
  const endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(videoUrl)}`;
  const res = await fetch(endpoint, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) {
    throw new Error(`TikTok oEmbed returned ${res.status}`);
  }
  const data = await res.json();
  const idMatch = videoUrl.match(/\/video\/(\d+)/i);
  return {
    title: data.title || '',
    authorName: data.author_name || '',
    authorUrl: data.author_url || '',
    thumbnailUrl: data.thumbnail_url || '',
    videoId: data.embed_product_id || idMatch?.[1] || '',
    html: data.html || '',
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const videoUrl = typeof req.query?.url === 'string' ? req.query.url.trim() : '';
  if (videoUrl) {
    if (!/^https?:\/\/(www\.|vm\.|vt\.)?tiktok\.com\//i.test(videoUrl)) {
      res.status(400).json({ error: 'URL TikTok tidak sah.' });
      return;
    }
    try {
      const oembed = await fetchTikTokOEmbed(videoUrl);
      res.status(200).json(oembed);
    } catch (error) {
      res.status(502).json({ error: error.message || 'Gagal mendapatkan maklumat video TikTok.' });
    }
    return;
  }

  const handle = sanitizeHandle(req.query?.handle || 'nonitalam');
  if (!handle) {
    res.status(400).json({ error: 'Username TikTok tidak sah.' });
    return;
  }

  const [live, feed] = await Promise.all([
    checkTikTokLiveStatus(handle),
    fetchProfileVideos(handle),
  ]);

  res.status(200).json({
    handle,
    profileUrl: `https://www.tiktok.com/@${handle}`,
    checkedAt: new Date().toISOString(),
    live,
    feedAvailable: feed.feedAvailable,
    profile: feed.profile,
    videos: feed.videos,
  });
}
