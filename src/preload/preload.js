'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miniPlayerAPI', {
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
  openSearch: (query) => ipcRenderer.invoke('search:open', query),
  pickLocalFolder: () => ipcRenderer.invoke('music:pickFolder'),
  loadSavedLocalFolder: () => ipcRenderer.invoke('music:loadSavedFolder'),
  checkUpdates: () => ipcRenderer.invoke('app:checkUpdates'),
  openReleaseUrl: (url) => ipcRenderer.invoke('app:openReleaseUrl', url),
  hideWindow: () => ipcRenderer.send('window:hide'),
  minimizeToIsland: () => ipcRenderer.send('window:minimize'),
  getIslandEnabled: () => ipcRenderer.invoke('island:getEnabled'),
  setIslandEnabled: (enabled) => ipcRenderer.invoke('island:setEnabled', Boolean(enabled)),
  dragStart: () => ipcRenderer.send('window:dragStart'),
  setListOpen: (open) => ipcRenderer.send('window:setListOpen', Boolean(open)),
  getVideoTitle: (videoId) => ipcRenderer.invoke('yt:getTitle', videoId),
  dragEnd: () => ipcRenderer.send('window:dragEnd'),
  setPinned: (pinned) => ipcRenderer.send('window:setPinned', Boolean(pinned)),
  reportStatus: (status) => ipcRenderer.send('player:status', status),

  onMediaSelected: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('media:selected', listener);
    return () => ipcRenderer.removeListener('media:selected', listener);
  },

  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, message) => callback(String(message || ''));
    ipcRenderer.on('update:status', listener);
    return () => ipcRenderer.removeListener('update:status', listener);
  },

  getNotes: () => ipcRenderer.invoke('notes:get'),
  markNotesRead: () => ipcRenderer.invoke('notes:markRead'),
  installUpdate: () => ipcRenderer.invoke('notes:installUpdate'),
  onNotesChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, info) => callback(info);
    ipcRenderer.on('notes:changed', listener);
    return () => ipcRenderer.removeListener('notes:changed', listener);
  },

  onListAdd: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => {
      if (!payload || typeof payload.videoId !== 'string' || !/^[\w-]{11}$/.test(payload.videoId)) return;
      callback({
        videoId: payload.videoId,
        title: typeof payload.title === 'string' ? payload.title.slice(0, 200) : null,
      });
    };
    ipcRenderer.on('list:add', listener);
    return () => ipcRenderer.removeListener('list:add', listener);
  },

  onPlayerCommand: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('player:command', listener);
    return () => ipcRenderer.removeListener('player:command', listener);
  },
});
