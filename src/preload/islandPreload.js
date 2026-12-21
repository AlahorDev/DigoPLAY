'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('islandAPI', {
  onState: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('island:state', (_event, status) => {
      if (!status || typeof status !== 'object') return;
      callback({
        title: typeof status.title === 'string' ? status.title.slice(0, 200) : '',
        isPlaying: Boolean(status.isPlaying),
        videoId: typeof status.videoId === 'string' && /^[\w-]{11}$/.test(status.videoId) ? status.videoId : null,
      });
    });
  },
  openPlayer: () => ipcRenderer.send('island:open'),
  command: (command) => {
    if (['togglePlay', 'next', 'prev'].includes(command)) ipcRenderer.send('island:command', command);
  },
});
