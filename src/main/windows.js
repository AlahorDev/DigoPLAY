'use strict';

const path = require('path');
const { BrowserWindow, screen, shell, ipcMain } = require('electron');
const { fetchVideoTitle } = require('./ytTitle');
const { parseYouTubeUrl } = require('./youtubeUrl');

const PLAYER_WIDTH = 360;
const PLAYER_HEIGHT = 508; // includes the "+ Adicionar à lista" bar
const LIST_EXTRA = 184;    // extra height while the list is open
const MARGIN = 10;

let searchWindow = null;

const CARD_INSET = 6;   // .window-shell padding in styles.css
const CARD_RADIUS = 18; // --radius-card in styles.css

/**
 * Rounded rectangle as 1px-high rows, for BrowserWindow.setShape.
 */
function roundedShape(width, height, inset, radius) {
  const w = width - inset * 2;
  const h = height - inset * 2;
  const rects = [];
  for (let y = 0; y < radius; y++) {
    const dy = radius - y - 0.5;
    const dx = Math.ceil(radius - Math.sqrt(Math.max(0, radius * radius - dy * dy)));
    rects.push({ x: inset + dx, y: inset + y, width: w - dx * 2, height: 1 });
    rects.push({ x: inset + dx, y: inset + h - 1 - y, width: w - dx * 2, height: 1 });
  }
  rects.push({ x: inset, y: inset + radius, width: w, height: h - radius * 2 });
  return rects;
}

/**
 * Creates the frameless, always-on-top Mini Player window.
 * Starts hidden (lives in the system tray) and disables backgroundThrottling
 * so the official YouTube IFrame Player continues playing when hidden.
 *
 * @param {string} serverUrl
 * @returns {BrowserWindow}
 */
function createPlayerWindow(serverUrl) {
  const win = new BrowserWindow({
    width: PLAYER_WIDTH,
    height: PLAYER_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    thickFrame: false,
    roundedCorners: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, '../preload/preload.js'),
    },
  });

  // Prevent top-level navigation away from the local renderer origin
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(serverUrl)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(targetUrl)) {
        shell.openExternal(targetUrl);
      }
    }
  });

  // Open links clicked inside the official YouTube embed (e.g. "Watch on YouTube") externally
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Clip the window to the rounded card. On Windows 10 a native title bar can be
  // painted behind transparent pixels (pinned window + click on the desktop);
  // with the window clipped there are no transparent pixels left to show it.
  win.setShape(roundedShape(PLAYER_WIDTH, PLAYER_HEIGHT, CARD_INSET, CARD_RADIUS));
  win.loadURL(`${serverUrl}/index.html`);
  return win;
}

/**
 * Positions the floating Mini Player window near the Windows system tray icon,
 * clamped neatly inside the nearest display's work area.
 *
 * @param {BrowserWindow} win
 * @param {import('electron').Tray} tray
 */
function positionWindowNearTray(win, tray) {
  const trayBounds = tray.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: trayBounds.x || 0,
    y: trayBounds.y || 0,
  });
  const { x: waX, y: waY, width: waW, height: waH } = display.workArea;
  const [winW, winH] = win.getSize();

  let x;
  let y;

  if (trayBounds.width > 0 && trayBounds.height > 0) {
    // Center horizontally over the tray icon
    x = Math.round(trayBounds.x + trayBounds.width / 2 - winW / 2);

    // Determine whether taskbar is at bottom, top, left, or right
    const isBottomTaskbar = trayBounds.y >= waY + waH - 4;
    const isTopTaskbar = trayBounds.y + trayBounds.height <= waY + 4;

    if (isBottomTaskbar) {
      y = waY + waH - winH - MARGIN;
    } else if (isTopTaskbar) {
      y = waY + MARGIN;
    } else {
      // Side taskbar
      y = Math.round(trayBounds.y + trayBounds.height / 2 - winH / 2);
    }
  } else {
    // Fallback to bottom-right corner of workArea
    x = waX + waW - winW - MARGIN;
    y = waY + waH - winH - MARGIN;
  }

  // Clamp inside workArea
  x = Math.max(waX + MARGIN, Math.min(x, waX + waW - winW - MARGIN));
  y = Math.max(waY + MARGIN, Math.min(y, waY + waH - winH - MARGIN));

  win.setPosition(x, y, false);
}

/**
 * DigoPLAY-styled floating chooser over `parent`. Resolves to the chosen action
 * ('cancel' if closed). choices: [{ label, action, style?: 'primary'|'cancel', default? }]
 */
function showChooser(parent, { title, detail, choices }) {
  return new Promise((resolve) => {
    const width = 460;
    const height = 200;
    const pb = parent.getBounds();
    const chooser = new BrowserWindow({
      parent,
      modal: true,
      width,
      height,
      x: Math.round(pb.x + (pb.width - width) / 2),
      y: Math.round(pb.y + (pb.height - height) / 2),
      show: false,
      frame: false,
      transparent: true,
      thickFrame: false,
      roundedCorners: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      title: 'DigoPLAY',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: path.join(__dirname, '../preload/chooserPreload.js'),
      },
    });
    chooser.setShape(roundedShape(width, height, CARD_INSET, CARD_RADIUS));

    let done = false;
    const finish = (action) => {
      if (done) return;
      done = true;
      ipcMain.removeListener('chooser:choice', onChoice);
      if (!chooser.isDestroyed()) chooser.destroy();
      resolve(action);
    };
    const onChoice = (event, action) => {
      if (event.sender === chooser.webContents) finish(action);
    };
    ipcMain.on('chooser:choice', onChoice);
    chooser.on('closed', () => finish('cancel'));
    chooser.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    chooser.webContents.on('will-navigate', (e) => e.preventDefault());
    chooser.once('ready-to-show', () => chooser.show());

    const payload = encodeURIComponent(JSON.stringify({ title, detail, choices }));
    chooser.loadFile(path.join(__dirname, '../renderer/chooser.html'), { hash: payload });
  });
}

/**
 * Opens a secondary sandboxed window displaying the official YouTube search page.
 * No preload or IPC privileges are given to the remote YouTube page.
 * When the user clicks a video or playlist, the chosen URL is captured and sent
 * to the Mini Player, and the search window closes immediately.
 *
 * @param {string} query
 * @param {(parsed: { type: 'video', videoId: string } | { type: 'playlist', playlistId: string, videoId: string | null }) => void} onMediaSelected
 */
function openSearchWindow(query, onMediaSelected, onAddToList) {
  const cleanQuery = typeof query === 'string' ? query.trim().slice(0, 200) : '';
  const targetUrl = cleanQuery
    ? `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`
    : 'https://www.youtube.com';

  if (searchWindow && !searchWindow.isDestroyed()) {
    searchWindow.loadURL(targetUrl);
    searchWindow.show();
    searchWindow.focus();
    return searchWindow;
  }

  let handledSelection = false;

  searchWindow = new BrowserWindow({
    width: 960,
    height: 680,
    minWidth: 640,
    minHeight: 480,
    title: 'Buscar no YouTube — DigoPLAY',
    autoHideMenuBar: true,
    backgroundColor: '#0f0f0f',
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // The search window never plays audio: the chosen video plays in DigoPLAY.
  searchWindow.webContents.setAudioMuted(true);

  const backToResults = () => {
    if (!searchWindow || searchWindow.isDestroyed()) return;
    const nav = searchWindow.webContents.navigationHistory;
    const parsedHere = parseYouTubeUrl(searchWindow.webContents.getURL());
    if (parsedHere && nav && nav.canGoBack()) nav.goBack();
  };

  // Clicking a video opens DigoPLAY's own floating chooser (nothing is injected
  // into YouTube's page): play now, add to "Minha lista" and keep searching, or cancel.
  const handleCandidateUrl = async (url, eventToPrevent) => {
    if (handledSelection) return;
    const parsed = parseYouTubeUrl(url);
    if (!parsed) return;
    handledSelection = true;
    if (eventToPrevent) eventToPrevent.preventDefault();

    const isPlaylist = parsed.type === 'playlist';
    const videoId = parsed.videoId || null;
    const title = videoId ? await fetchVideoTitle(videoId) : null;
    if (!searchWindow || searchWindow.isDestroyed()) return;

    const choices = [
      { label: isPlaylist ? '▶  Tocar playlist' : '▶  Tocar agora', action: 'play', default: !videoId },
    ];
    if (videoId && typeof onAddToList === 'function') {
      choices.push({ label: isPlaylist ? '+  Adicionar este vídeo' : '+  Adicionar à lista', action: 'add', style: 'primary', default: true });
    }
    choices.push({ label: 'Cancelar', action: 'cancel', style: 'cancel' });

    const action = await showChooser(searchWindow, {
      title: title || (isPlaylist ? 'Playlist selecionada' : 'Vídeo selecionado'),
      detail: isPlaylist
        ? 'Esse vídeo faz parte de uma playlist. Tocar a playlist inteira ou adicionar só este vídeo à "Minha lista"?'
        : 'Tocar agora ou adicionar à "Minha lista" e continuar pesquisando?',
      choices,
    });
    if (!searchWindow || searchWindow.isDestroyed()) return;

    if (action === 'play') {
      searchWindow.close();
      setTimeout(() => onMediaSelected(parsed), 60);
      return;
    }
    if (action === 'add') onAddToList(videoId, title);
    backToResults();
    // allow choosing the next video
    setTimeout(() => { handledSelection = false; }, 400);
  };

  searchWindow.webContents.on('will-navigate', (event, url) => {
    handleCandidateUrl(url, event);
  });

  searchWindow.webContents.on('did-navigate', (_event, url) => {
    handleCandidateUrl(url, null);
  });

  // YouTube is an SPA: clicking a search result triggers in-page navigation
  searchWindow.webContents.on('did-navigate-in-page', (_event, url) => {
    handleCandidateUrl(url, null);
  });

  searchWindow.webContents.setWindowOpenHandler(({ url }) => {
    const parsed = parseYouTubeUrl(url);
    if (parsed) {
      handleCandidateUrl(url, null);
      return { action: 'deny' };
    }
    if (/^https?:\/\/(www\.)?youtube\.com/i.test(url)) {
      if (searchWindow && !searchWindow.isDestroyed()) {
        searchWindow.loadURL(url);
      }
    }
    return { action: 'deny' };
  });

  searchWindow.on('closed', () => {
    searchWindow = null;
  });

  searchWindow.loadURL(targetUrl);
  return searchWindow;
}

function isSearchWindowOpen() {
  return Boolean(searchWindow && !searchWindow.isDestroyed());
}

/**
 * Opens/closes the list area: the window grows upward (it sits near the tray)
 * and is re-clipped to the rounded card.
 */
function setListOpen(win, open) {
  if (!win || win.isDestroyed()) return;
  const height = PLAYER_HEIGHT + (open ? LIST_EXTRA : 0);
  const bounds = win.getBounds();
  if (bounds.height === height) return;
  const area = screen.getDisplayMatching(bounds).workArea;
  let y = bounds.y - (height - bounds.height);
  y = Math.max(area.y, Math.min(y, area.y + area.height - height));
  win.setBounds({ x: bounds.x, y, width: PLAYER_WIDTH, height });
  win.setShape(roundedShape(PLAYER_WIDTH, height, CARD_INSET, CARD_RADIUS));
}

// "Ilha" (estilo Dynamic Island): pílula fixa no topo, no meio da tela
const ISLAND_WIDTH = 150;
const ISLAND_HEIGHT = 54;

function createIslandWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    width: ISLAND_WIDTH,
    height: ISLAND_HEIGHT,
    x: Math.round(workArea.x + (workArea.width - ISLAND_WIDTH) / 2),
    y: workArea.y + 4,
    show: false,
    frame: false,
    transparent: true,
    thickFrame: false,
    roundedCorners: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    title: 'DigoPLAY',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, '../preload/islandPreload.js'),
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setShape(roundedShape(ISLAND_WIDTH, ISLAND_HEIGHT, 6, (ISLAND_HEIGHT - 12) / 2));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '../renderer/island.html'));
  return win;
}

module.exports = {
  createIslandWindow,
  createPlayerWindow,
  setListOpen,
  positionWindowNearTray,
  openSearchWindow,
  isSearchWindowOpen,
  showChooser,
};
