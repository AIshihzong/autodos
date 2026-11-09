// Exposes the few native features the web UI can use when running in the desktop app.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('crewboard', {
  desktop: true,
  platform: process.platform,
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
});
