const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getWindows: () => ipcRenderer.invoke('get-windows'),
  getIcon: (exePath) => ipcRenderer.invoke('get-icon', exePath),
  moveWindow: (layout, name) => ipcRenderer.invoke('move-window', layout, name || ''),
  getPinned: () => ipcRenderer.invoke('get-pinned'),
  pinWindow: (data) => ipcRenderer.invoke('pin-window', data),
  unpinWindow: (hwnd) => ipcRenderer.invoke('unpin-window', hwnd),
  activateWindow: (hwnd, processPath) => ipcRenderer.invoke('activate-window', hwnd, processPath || ''),
  activateTab: (hwnd, tabIndex) => ipcRenderer.invoke('activate-tab', hwnd, tabIndex),
  getSystemStats: () => ipcRenderer.invoke('get-system-stats'),
  minimizeSelf: () => ipcRenderer.invoke('minimize-self'),
});
