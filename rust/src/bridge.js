// Gives the screens the same APIs they had in the Electron version.
(() => {
  if (window.top !== window) return;
  // Covers and logos can't be dragged out of the window (it would copy the image)
  window.addEventListener('dragstart', (event) => event.preventDefault(), true);
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const send = (cmd, args) => { invoke(cmd, args).catch(() => {}); };
  const listeners = {};
  const on = (event) => (callback) => {
    if (typeof callback !== 'function') return () => {};
    (listeners[event] = listeners[event] || new Set()).add(callback);
    return () => listeners[event].delete(callback);
  };
  // Called by Rust
  Object.defineProperty(window, '__digo', {
    value: (event, payload) => (listeners[event] || []).forEach((fn) => fn(payload)),
  });

  if (window.__DIGO_WINDOW__ === 'player') {
    window.miniPlayerAPI = {
      loadState: () => invoke('state_load'),
      saveState: (state) => invoke('state_save', { state }),
      openSearch: (query) => invoke('search_open', { query: String(query || '') }),
      pickLocalFolder: () => invoke('pick_folder'),
      loadSavedLocalFolder: () => invoke('load_saved_folder'),
      checkUpdates: () => invoke('check_updates'),
      openReleaseUrl: (url) => invoke('open_release_url', { url: String(url || '') }),
      hideWindow: () => send('window_hide'),
      minimizeToIsland: () => send('window_minimize'),
      getIslandEnabled: () => invoke('island_get_enabled'),
      setIslandEnabled: (enabled) => invoke('island_set_enabled', { enabled: Boolean(enabled) }),
      dragStart: () => send('drag_start'),
      dragEnd: () => {}, // Windows itself ends the drag
      setListOpen: (open) => send('set_list_open', { open: Boolean(open) }),
      getVideoTitle: (videoId) => invoke('get_title', { videoId: String(videoId || '') }),
      setPinned: (pinned) => send('set_pinned', { pinned: Boolean(pinned) }),
      reportStatus: (status) => send('report_status', { status }),
      getNotes: () => invoke('notes_get'),
      markNotesRead: () => invoke('notes_mark_read'),
      installUpdate: () => invoke('install_update'),
      onMediaSelected: on('media:selected'),
      onUpdateStatus: on('update:status'),
      onNotesChanged: on('notes:changed'),
      onListAdd: on('list:add'),
      onPlayerCommand: on('player:command'),
    };
  } else if (window.__DIGO_WINDOW__ === 'island') {
    window.islandAPI = {
      onState: (callback) => { on('island:state')(callback); send('island_ready'); },
      onSpectrum: on('island:spectrum'),
      openPlayer: () => send('island_open'),
      command: (command) => send('island_command', { command: String(command) }),
    };
  } else if (window.__DIGO_WINDOW__ === 'chooser') {
    window.chooserAPI = {
      getData: () => window.__DIGO_DATA__ || {},
      choose: (action) => send('chooser_choose', { action: String(action || 'cancel') }),
    };
  }
})();
