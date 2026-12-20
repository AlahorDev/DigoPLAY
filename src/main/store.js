'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { VIDEO_ID_REGEX, PLAYLIST_ID_REGEX } = require('./youtubeUrl');

const MAX_QUEUE_ITEMS = 500;

const DEFAULT_STATE = Object.freeze({
  volume: 80,
  muted: false,
  mode: 'queue', // 'queue' | 'playlist' | 'local'
  queue: [],
  currentIndex: 0,
  playlistId: null,
  playlistIndex: 0,
  localFolder: null,
  localIndex: 0,
});

function getStorePath() {
  return path.join(app.getPath('userData'), 'mini-player-state.json');
}

function sanitizeState(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STATE, queue: [] };
  }

  const volumeNum = Number(raw.volume);
  const volume = Number.isFinite(volumeNum)
    ? Math.max(0, Math.min(100, Math.round(volumeNum)))
    : DEFAULT_STATE.volume;

  const muted = Boolean(raw.muted);
  const mode =
    raw.mode === 'playlist' || raw.mode === 'local' ? raw.mode : 'queue';

  const queue = [];
  if (Array.isArray(raw.queue)) {
    for (const item of raw.queue) {
      if (queue.length >= MAX_QUEUE_ITEMS) break;
      if (!item || typeof item !== 'object') continue;
      if (typeof item.videoId !== 'string' || !VIDEO_ID_REGEX.test(item.videoId)) continue;
      const title = typeof item.title === 'string'
        ? item.title.trim().slice(0, 200)
        : `Vídeo ${item.videoId}`;
      queue.push({ videoId: item.videoId, title: title || `Vídeo ${item.videoId}` });
    }
  }

  let currentIndex = Number.isInteger(raw.currentIndex) ? raw.currentIndex : 0;
  if (queue.length === 0) {
    currentIndex = 0;
  } else {
    currentIndex = Math.max(0, Math.min(queue.length - 1, currentIndex));
  }

  const playlistId =
    typeof raw.playlistId === 'string' && PLAYLIST_ID_REGEX.test(raw.playlistId)
      ? raw.playlistId
      : null;

  const playlistIndex =
    Number.isInteger(raw.playlistIndex) && raw.playlistIndex >= 0
      ? raw.playlistIndex
      : 0;

  const localFolder =
    typeof raw.localFolder === 'string' && raw.localFolder.trim().length > 0 && raw.localFolder.length <= 1024
      ? raw.localFolder.trim()
      : null;

  const localIndex =
    Number.isInteger(raw.localIndex) && raw.localIndex >= 0
      ? raw.localIndex
      : 0;

  let resolvedMode = 'queue';
  if (mode === 'playlist' && playlistId) resolvedMode = 'playlist';
  else if (mode === 'local' && localFolder) resolvedMode = 'local';

  return {
    volume,
    muted,
    mode: resolvedMode,
    queue,
    currentIndex,
    playlistId,
    playlistIndex,
    localFolder,
    localIndex,
  };
}

function loadState() {
  const filePath = getStorePath();
  try {
    if (!fs.existsSync(filePath)) {
      return { ...DEFAULT_STATE, queue: [] };
    }
    const content = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(content);
    return sanitizeState(parsed);
  } catch {
    return { ...DEFAULT_STATE, queue: [] };
  }
}

function saveState(rawState) {
  const clean = sanitizeState(rawState);
  const filePath = getStorePath();
  const tempPath = `${filePath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tempPath, JSON.stringify(clean, null, 2), 'utf8');
    fs.renameSync(tempPath, filePath);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  DEFAULT_STATE,
  loadState,
  saveState,
  sanitizeState,
};
