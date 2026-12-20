'use strict';

const ALLOWED_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const PLAYLIST_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;

/**
 * Parses an official YouTube URL into a validated video or playlist descriptor.
 * Returns null if the input is not a valid YouTube video/playlist link.
 *
 * @param {string} rawInput
 * @returns {{ type: 'video', videoId: string } | { type: 'playlist', playlistId: string, videoId: string | null } | null}
 */
function parseYouTubeUrl(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  let url;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    url = new URL(withProtocol);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    return null;
  }

  let videoId = null;
  let playlistId = null;

  const listParam = url.searchParams.get('list');
  if (listParam && PLAYLIST_ID_REGEX.test(listParam)) {
    playlistId = listParam;
  }

  if (host === 'youtu.be') {
    const segment = url.pathname.split('/').filter(Boolean)[0];
    if (segment && VIDEO_ID_REGEX.test(segment)) {
      videoId = segment;
    }
  } else {
    const pathname = url.pathname;
    if (pathname === '/watch') {
      const v = url.searchParams.get('v');
      if (v && VIDEO_ID_REGEX.test(v)) {
        videoId = v;
      }
    } else if (pathname.startsWith('/shorts/') || pathname.startsWith('/embed/') || pathname.startsWith('/live/')) {
      const parts = pathname.split('/').filter(Boolean);
      if (parts[1] && VIDEO_ID_REGEX.test(parts[1])) {
        videoId = parts[1];
      }
    }
  }

  if (playlistId && (url.pathname === '/playlist' || !videoId || listParam)) {
    // If it's a /playlist URL or a watch URL explicitly referencing a playlist
    if (url.pathname === '/playlist') {
      return { type: 'playlist', playlistId, videoId: null };
    }
    if (playlistId && videoId) {
      return { type: 'playlist', playlistId, videoId };
    }
  }

  if (videoId) {
    return { type: 'video', videoId };
  }

  if (playlistId) {
    return { type: 'playlist', playlistId, videoId: null };
  }

  return null;
}

module.exports = {
  parseYouTubeUrl,
  VIDEO_ID_REGEX,
  PLAYLIST_ID_REGEX,
};
