'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Data comes in the URL hash (JSON) set by the main process.
function readData() {
  try {
    return JSON.parse(decodeURIComponent(window.location.hash.slice(1)));
  } catch {
    return {};
  }
}

contextBridge.exposeInMainWorld('chooserAPI', {
  getData: readData,
  choose: (action) => ipcRenderer.send('chooser:choice', String(action || 'cancel')),
});
