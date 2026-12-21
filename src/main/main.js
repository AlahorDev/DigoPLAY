'use strict';

const fs = require('fs');
const https = require('https');
const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, dialog, shell, screen, session, desktopCapturer } = require('electron');
const { autoUpdater } = require('electron-updater');
const pkg = require('../../package.json');
const { startStaticServer, AUDIO_MIME_TYPES } = require('./staticServer');
const { loadState, saveState } = require('./store');
const { fetchVideoTitle } = require('./ytTitle');
const {
  createPlayerWindow,
  positionWindowNearTray,
  openSearchWindow,
  isSearchWindowOpen,
  setListOpen,
  createIslandWindow,
} = require('./windows');

// Allow smooth playback transitions & tray play/pause even while window is hidden
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Single-instance lock so launching the app twice focuses the existing tray player
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let tray = null;
let playerWindow = null;
let staticServer = null;
let setLocalTracksFn = null;
let isQuitting = false;
let isWindowPinned = false;
let isDialogOpen = false;
let lastBlurTime = 0;

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

// Automatic updates (installed app only): when a new GitHub release exists,
// ask "Atualizar agora?"; on yes, download inside the app and reinstall.
let updatePromptOpen = false;
let updateDownloading = false;
let declinedVersion = null;

function sendUpdateStatus(message) {
  if (playerWindow && !playerWindow.isDestroyed()) {
    playerWindow.webContents.send('update:status', message);
  }
}

// Release notes come from the GitHub release body (NOTAS.md) as HTML or text.
function releaseNotesText(updateInfo) {
  let notes = updateInfo && updateInfo.releaseNotes;
  if (Array.isArray(notes)) notes = notes.map((n) => (n && n.note) || '').join('\n');
  if (typeof notes !== 'string') return '';
  const text = notes
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[*#`]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > 3000 ? `${text.slice(0, 3000)}...` : text;
}

// ---------- Notas de atualização (sininho) ----------
const NOTES_REPO = 'AlahorDev/DigoPLAY';
const notesInfo = { currentVersion: null, notes: '', update: null };

function notesFile() {
  return path.join(app.getPath('userData'), 'notas-lidas.json');
}

function readSeen() {
  try {
    return JSON.parse(fs.readFileSync(notesFile(), 'utf8')) || {};
  } catch {
    return {};
  }
}

function notesSnapshot() {
  const seen = readSeen();
  let unread = 0;
  if (notesInfo.notes && seen.notes !== notesInfo.currentVersion) unread += 1;
  if (notesInfo.update && seen.update !== notesInfo.update.version) unread += 1;
  return { ...notesInfo, unread };
}

function broadcastNotes() {
  if (playerWindow && !playerWindow.isDestroyed()) {
    playerWindow.webContents.send('notes:changed', notesSnapshot());
  }
}

function markNotesRead() {
  const seen = readSeen();
  if (notesInfo.notes) seen.notes = notesInfo.currentVersion;
  if (notesInfo.update) seen.update = notesInfo.update.version;
  try {
    fs.writeFileSync(notesFile(), JSON.stringify(seen));
  } catch {
    // ignore
  }
  return notesSnapshot();
}

function setAvailableUpdate(version, notes) {
  if (notesInfo.update && notesInfo.update.version === version && notesInfo.update.notes) return;
  notesInfo.update = { version, notes: notes || '' };
  broadcastNotes();
}

// Body of the GitHub release (NOTAS.md) for one version
function fetchReleaseNotes(version) {
  return new Promise((resolve) => {
    const req = https.get(
      {
        hostname: 'api.github.com',
        path: `/repos/${NOTES_REPO}/releases/tags/v${encodeURIComponent(version)}`,
        headers: { 'User-Agent': `DigoPLAY/${app.getVersion()}`, Accept: 'application/vnd.github+json' },
        timeout: 10000,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { if (body.length < 200000) body += chunk; });
        res.on('end', () => {
          try {
            const data = res.statusCode === 200 ? JSON.parse(body) : null;
            resolve(data && typeof data.body === 'string' ? releaseNotesText({ releaseNotes: data.body }) : '');
          } catch {
            resolve('');
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); resolve(''); });
    req.on('error', () => resolve(''));
  });
}

async function loadCurrentNotes() {
  notesInfo.currentVersion = app.getVersion();
  notesInfo.notes = await fetchReleaseNotes(notesInfo.currentVersion);
  broadcastNotes();
}

async function promptForUpdate(version, fromUserClick, notes = '') {
  if (updatePromptOpen || updateDownloading) return;
  if (!fromUserClick && declinedVersion === version) return;
  updatePromptOpen = true;
  isDialogOpen = true;
  try {
    const { response } = await dialog.showMessageBox({
      type: 'question',
      title: 'DigoPLAY',
      message: `Nova versão v${version} disponível!`,
      detail: `${notes ? `Novidades:\n\n${notes.length > 700 ? `${notes.slice(0, 700)}...` : notes}\n\n` : ''}Quer atualizar agora? O DigoPLAY vai baixar a atualização, fechar, instalar e abrir de novo sozinho.`,
      buttons: ['Sim, atualizar', 'Não'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) {
      declinedVersion = version;
      sendUpdateStatus('Atualização adiada.');
      return;
    }
    await startUpdateDownload();
  } finally {
    updatePromptOpen = false;
    isDialogOpen = false;
  }
}

async function startUpdateDownload() {
  if (updateDownloading) return;
  if (!app.isPackaged) {
    shell.openExternal(`https://github.com/${NOTES_REPO}/releases/latest`);
    return;
  }
  try {
    updateDownloading = true;
    sendUpdateStatus('Baixando atualização... 0%');
    await autoUpdater.downloadUpdate();
  } catch {
    updateDownloading = false;
    sendUpdateStatus('Erro ao baixar a atualização. Tente novamente.');
  }
}

function setupAutoUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('download-progress', (progress) => {
    sendUpdateStatus(`Baixando atualização... ${Math.round(progress.percent || 0)}%`);
  });

  autoUpdater.on('update-downloaded', () => {
    sendUpdateStatus('Instalando atualização...');
    isQuitting = true;
    setTimeout(() => {
      // Close everything of the running app so the installer can replace the files,
      // then install silently and reopen DigoPLAY automatically.
      if (tray) { tray.destroy(); tray = null; }
      if (staticServer) { staticServer.close(); staticServer = null; }
      BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.destroy(); });
      autoUpdater.quitAndInstall(true, true);
    }, 800);
  });

  autoUpdater.on('error', () => {
    if (updateDownloading) {
      updateDownloading = false;
      sendUpdateStatus('Erro ao baixar a atualização. Tente novamente.');
    }
  });

  // Silent check shortly after start and every 4 hours: asks only if there is a new version
  const runCheck = async () => {
    try {
      const result = await autoUpdater.checkForUpdates();
      const version = result && result.updateInfo && result.updateInfo.version;
      if (version && compareSemver(version, app.getVersion()) > 0) {
        setAvailableUpdate(version, releaseNotesText(result.updateInfo));
        promptForUpdate(version, false, releaseNotesText(result.updateInfo));
      }
    } catch {
      // offline or no release yet
    }
  };
  setTimeout(runCheck, 10000);
  setInterval(runCheck, 4 * 60 * 60 * 1000);
}

async function checkForUpdatesInstalled() {
  const currentVersion = app.getVersion();
  if (updateDownloading) {
    return { status: 'downloading', currentVersion, message: 'A atualização já está sendo baixada...' };
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    const version = result && result.updateInfo && result.updateInfo.version;
    if (version && compareSemver(version, currentVersion) > 0) {
      setAvailableUpdate(version, releaseNotesText(result.updateInfo));
      promptForUpdate(version, true, releaseNotesText(result.updateInfo));
      return { status: 'available', currentVersion, latestVersion: version, message: `Nova versão v${version} disponível!` };
    }
    return { status: 'up-to-date', currentVersion, message: `Você já está na versão mais recente (v${currentVersion}).` };
  } catch {
    return { status: 'error', currentVersion, message: 'Não foi possível verificar agora. Confira sua internet.' };
  }
}

function checkForUpdates() {
  if (app.isPackaged) return checkForUpdatesInstalled();
  const currentVersion = app.getVersion() || pkg.version || '1.0.0';
  const repo = typeof pkg.githubRepo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(pkg.githubRepo)
    ? pkg.githubRepo
    : null;

  if (!repo) {
    return Promise.resolve({
      status: 'error',
      currentVersion,
      message: 'Repositório do GitHub não configurado no package.json.',
    });
  }

  return new Promise((resolve) => {
    const req = https.get(
      {
        hostname: 'api.github.com',
        path: `/repos/${repo}/releases/latest`,
        headers: {
          'User-Agent': `DigoPLAY/${currentVersion}`,
          Accept: 'application/vnd.github+json',
        },
        timeout: 8000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          if (body.length < 200000) body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode === 404) {
            resolve({
              status: 'none',
              currentVersion,
              message: `Nenhuma release publicada ainda (v${currentVersion}).`,
            });
            return;
          }
          if (res.statusCode !== 200) {
            resolve({
              status: 'error',
              currentVersion,
              message: `Não foi possível verificar agora (HTTP ${res.statusCode}).`,
            });
            return;
          }
          try {
            const data = JSON.parse(body);
            const latestTag = String(data.tag_name || '').trim();
            const latestVersion = latestTag.replace(/^v/i, '');
            const releaseUrl = typeof data.html_url === 'string' && /^https:\/\/github\.com\//i.test(data.html_url)
              ? data.html_url
              : `https://github.com/${repo}/releases`;

            if (latestVersion && compareSemver(latestVersion, currentVersion) > 0) {
              setAvailableUpdate(latestVersion, releaseNotesText({ releaseNotes: data.body || '' }));
              resolve({
                status: 'available',
                currentVersion,
                latestVersion,
                releaseUrl,
                message: `Nova versão v${latestVersion} disponível!`,
              });
            } else {
              resolve({
                status: 'up-to-date',
                currentVersion,
                latestVersion: latestVersion || currentVersion,
                releaseUrl,
                message: `Você já está na versão mais recente (v${currentVersion}).`,
              });
            }
          } catch {
            resolve({
              status: 'error',
              currentVersion,
              message: 'Resposta inválida ao verificar atualizações.',
            });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({
        status: 'error',
        currentVersion,
        message: 'Tempo esgotado ao verificar atualizações.',
      });
    });

    req.on('error', () => {
      resolve({
        status: 'error',
        currentVersion,
        message: 'Sem conexão para verificar atualizações.',
      });
    });
  });
}

function scanAudioFolder(folderPath) {
  if (!folderPath || typeof folderPath !== 'string') return null;
  try {
    const stat = fs.statSync(folderPath);
    if (!stat.isDirectory()) return null;
    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    const audioFiles = entries
      .filter((e) => e.isFile() && Boolean(AUDIO_MIME_TYPES[path.extname(e.name).toLowerCase()]))
      .map((e) => path.join(folderPath, e.name))
      .sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true, sensitivity: 'base' }));

    const tracks = setLocalTracksFn ? setLocalTracksFn(audioFiles) : [];
    return {
      folderPath,
      folderName: path.basename(folderPath) || folderPath,
      tracks,
    };
  } catch {
    return null;
  }
}

let playerStatus = {
  title: 'Nenhuma música tocando',
  isPlaying: false,
  videoId: null,
};

// ---------- Ilha (estilo Dynamic Island) ----------
let islandWindow = null;

function islandFile() {
  return path.join(app.getPath('userData'), 'ilha.json');
}

function isIslandEnabled() {
  try {
    return JSON.parse(fs.readFileSync(islandFile(), 'utf8')).enabled !== false;
  } catch {
    return true;
  }
}

function setIslandEnabled(enabled) {
  try {
    fs.writeFileSync(islandFile(), JSON.stringify({ enabled: Boolean(enabled) }));
  } catch {
    // ignore
  }
  if (!enabled) hideIsland();
  return isIslandEnabled();
}

function sendIslandState() {
  if (islandWindow && !islandWindow.isDestroyed()) {
    islandWindow.webContents.send('island:state', playerStatus);
  }
}

function showIsland() {
  if (!isIslandEnabled() || isQuitting) return;
  const hasMedia = playerStatus.videoId || (playerStatus.title && playerStatus.title !== 'Nenhuma música tocando');
  if (!hasMedia) return;
  if (!islandWindow || islandWindow.isDestroyed()) {
    islandWindow = createIslandWindow();
    islandWindow.on('closed', () => { islandWindow = null; });
    islandWindow.webContents.on('did-finish-load', sendIslandState);
  } else {
    sendIslandState();
  }
  islandWindow.showInactive();
}

function hideIsland() {
  if (islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()) {
    islandWindow.hide();
  }
}

function showPlayerWindow() {
  hideIsland();
  if (!playerWindow || playerWindow.isDestroyed() || !tray) return;
  positionWindowNearTray(playerWindow, tray);
  playerWindow.show();
  playerWindow.focus();
}

function hidePlayerWindow() {
  if (!playerWindow || playerWindow.isDestroyed()) return;
  if (playerWindow.isVisible()) {
    playerWindow.hide();
  }
}

function togglePlayerWindow() {
  if (!playerWindow || playerWindow.isDestroyed()) return;

  // On Windows, clicking the tray icon blurs the popup window milliseconds
  // before the tray 'click' event fires. Ignore re-open right after blur.
  if (Date.now() - lastBlurTime < 220) {
    return;
  }

  if (playerWindow.isVisible()) {
    hidePlayerWindow();
  } else {
    showPlayerWindow();
  }
}

function sendControlCommand(command) {
  if (playerWindow && !playerWindow.isDestroyed()) {
    playerWindow.webContents.send('player:command', command);
  }
}

// Start with Windows: on by default on the first run of the installed app,
// then the tray menu option decides. The app starts hidden in the tray.
function isAutoStartEnabled() {
  return app.isPackaged && app.getLoginItemSettings().openAtLogin;
}

function setAutoStart(enabled) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
}

function setupAutoStart() {
  if (!app.isPackaged) return;
  const flagFile = path.join(app.getPath('userData'), 'autostart-configurado');
  if (fs.existsSync(flagFile)) return;
  setAutoStart(true);
  try { fs.writeFileSync(flagFile, '1'); } catch { /* try again next start */ }
}

function updateTrayUI() {
  if (!tray) return;

  const tooltipTitle = playerStatus.title
    ? `DigoPLAY — ${playerStatus.title}`
    : 'DigoPLAY';
  tray.setToolTip(tooltipTitle.slice(0, 127));

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Abrir',
      click: () => showPlayerWindow(),
    },
    {
      label: playerStatus.isPlaying ? 'Pausar (Play / Pausa)' : 'Play / Pausa',
      click: () => sendControlCommand('togglePlay'),
    },
    {
      label: 'Próxima',
      click: () => sendControlCommand('next'),
    },
    { type: 'separator' },
    {
      label: 'Iniciar com o Windows',
      type: 'checkbox',
      checked: isAutoStartEnabled(),
      enabled: app.isPackaged,
      click: (item) => {
        setAutoStart(item.checked);
        updateTrayUI();
      },
    },
    {
      label: 'Verificar atualizações',
      click: async () => {
        showPlayerWindow();
        if (playerWindow && !playerWindow.isDestroyed()) {
          playerWindow.webContents.send('player:command', 'checkUpdates');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Sair',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

function createTray() {
  const iconPath = path.join(__dirname, '../../assets/tray-icon.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip('DigoPLAY');

  tray.on('click', () => {
    togglePlayerWindow();
  });

  updateTrayUI();
}

function registerIpcHandlers() {
  ipcMain.handle('state:load', () => {
    return loadState();
  });

  ipcMain.handle('state:save', (_event, rawState) => {
    return saveState(rawState);
  });

  ipcMain.handle('search:open', (_event, rawQuery) => {
    const query = typeof rawQuery === 'string' ? rawQuery.trim().slice(0, 200) : '';
    openSearchWindow(
      query,
      (parsedMedia) => {
        if (playerWindow && !playerWindow.isDestroyed()) {
          playerWindow.webContents.send('media:selected', parsedMedia);
          showPlayerWindow();
        }
      },
      (videoId, title) => {
        if (playerWindow && !playerWindow.isDestroyed()) {
          playerWindow.webContents.send('list:add', { videoId, title });
        }
      }
    );
    return true;
  });

  ipcMain.handle('music:pickFolder', async () => {
    if (!playerWindow || playerWindow.isDestroyed()) return { canceled: true };
    isDialogOpen = true;
    try {
      const result = await dialog.showOpenDialog(playerWindow, {
        title: 'Selecionar pasta de músicas — DigoPLAY',
        properties: ['openDirectory'],
      });
      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { canceled: true };
      }
      const scanned = scanAudioFolder(result.filePaths[0]);
      if (!scanned) return { canceled: false, error: 'Não foi possível ler a pasta selecionada.' };
      return { canceled: false, ...scanned };
    } finally {
      isDialogOpen = false;
      if (playerWindow && !playerWindow.isDestroyed()) {
        showPlayerWindow();
      }
    }
  });

  ipcMain.handle('music:loadSavedFolder', () => {
    const saved = loadState();
    if (!saved.localFolder) return null;
    return scanAudioFolder(saved.localFolder);
  });

  ipcMain.handle('notes:get', () => notesSnapshot());
  ipcMain.handle('notes:markRead', () => markNotesRead());
  ipcMain.handle('notes:installUpdate', () => startUpdateDownload());

  ipcMain.handle('app:checkUpdates', async () => {
    return checkForUpdates();
  });

  ipcMain.handle('app:openReleaseUrl', (_event, url) => {
    if (typeof url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\/.*)?$/i.test(url)) {
      shell.openExternal(url);
      return true;
    }
    return false;
  });

  let dragTimer = null;
  const stopDrag = () => {
    if (dragTimer) { clearInterval(dragTimer); dragTimer = null; }
  };
  ipcMain.on('window:dragStart', () => {
    if (!playerWindow || playerWindow.isDestroyed()) return;
    stopDrag();
    const startCursor = screen.getCursorScreenPoint();
    const [startX, startY] = playerWindow.getPosition();
    const [width, height] = playerWindow.getSize();
    dragTimer = setInterval(() => {
      if (!playerWindow || playerWindow.isDestroyed()) { stopDrag(); return; }
      const cursor = screen.getCursorScreenPoint();
      playerWindow.setBounds({
        x: startX + cursor.x - startCursor.x,
        y: startY + cursor.y - startCursor.y,
        width,
        height,
      });
    }, 16);
    const thisTimer = dragTimer;
    setTimeout(() => { if (dragTimer === thisTimer) stopDrag(); }, 60000);
  });
  ipcMain.on('window:dragEnd', stopDrag);

  ipcMain.on('window:setListOpen', (_event, open) => {
    setListOpen(playerWindow, Boolean(open));
  });

  ipcMain.handle('yt:getTitle', (_event, videoId) => fetchVideoTitle(videoId));

  ipcMain.on('window:hide', () => {
    hidePlayerWindow();
  });

  // "–" button: hide the player and show the island at the top of the screen
  ipcMain.on('window:minimize', () => {
    hidePlayerWindow();
    showIsland();
  });
  ipcMain.on('island:open', () => showPlayerWindow());
  ipcMain.on('island:command', (_event, command) => {
    if (['togglePlay', 'next', 'prev'].includes(command)) sendControlCommand(command);
  });
  ipcMain.handle('island:getEnabled', () => isIslandEnabled());
  ipcMain.handle('island:setEnabled', (_event, enabled) => setIslandEnabled(enabled));

  ipcMain.on('window:setPinned', (_event, pinned) => {
    // The window is always-on-top from creation. Calling setAlwaysOnTop again on a
    // transparent window makes Windows 10 draw its native title bar behind it.
    isWindowPinned = Boolean(pinned);
  });

  ipcMain.on('player:status', (_event, rawStatus) => {
    if (!rawStatus || typeof rawStatus !== 'object') return;
    const title = typeof rawStatus.title === 'string'
      ? rawStatus.title.trim().slice(0, 120)
      : 'Nenhuma música tocando';
    const isPlaying = Boolean(rawStatus.isPlaying);
    const videoId = typeof rawStatus.videoId === 'string' && /^[\w-]{11}$/.test(rawStatus.videoId)
      ? rawStatus.videoId
      : null;

    if (playerStatus.title !== title || playerStatus.isPlaying !== isPlaying || playerStatus.videoId !== videoId) {
      const trayChanged = playerStatus.title !== title || playerStatus.isPlaying !== isPlaying;
      playerStatus = { title, isPlaying, videoId };
      if (trayChanged) updateTrayUI();
      sendIslandState();
    }
  });
}

app.on('second-instance', () => {
  showPlayerWindow();
});

// Island waves: let ONLY the island page capture the PC's sound (Windows loopback),
// without any picker. Nothing is recorded or saved: it is only measured.
function setupIslandAudioCapture() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const frameUrl = (request.frame && request.frame.url) || '';
    const fromIsland = islandWindow && !islandWindow.isDestroyed()
      && frameUrl.startsWith('file:') && frameUrl.includes('island.html');
    if (!fromIsland) {
      callback({});
      return;
    }
    desktopCapturer.getSources({ types: ['screen'] })
      .then((sources) => callback(sources[0] ? { video: sources[0], audio: 'loopback' } : {}))
      .catch(() => callback({}));
  });
}

app.whenReady().then(async () => {
  setupIslandAudioCapture();
  const rendererDir = path.join(__dirname, '../renderer');
  const started = await startStaticServer(rendererDir);
  staticServer = started.server;
  setLocalTracksFn = started.setLocalTracks;

  registerIpcHandlers();
  createTray();
  setupAutoUpdater();
  loadCurrentNotes();
  setupAutoStart();
  updateTrayUI();

  playerWindow = createPlayerWindow(started.url);

  // Hide popup when user clicks outside, unless locked/pinned on screen or file dialog is open
  playerWindow.on('blur', () => {
    // Keep track of blur time to avoid flicker when toggling via tray click
    lastBlurTime = Date.now();
    if (isWindowPinned || isDialogOpen) return;
    if (!isSearchWindowOpen()) {
      hidePlayerWindow();
    } else {
      hidePlayerWindow();
    }
  });

  // Intercept close so the window hides to the tray unless user chose "Sair"
  playerWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hidePlayerWindow();
    }
  });
});

// Keep the app alive in the system tray when windows are hidden/closed
app.on('window-all-closed', (event) => {
  if (!isQuitting) {
    event.preventDefault();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
});
