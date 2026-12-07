const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nova', {
  isDesktop: true,
  saveFile: data => ipcRenderer.invoke('file:save', data),
  saveBinary: data => ipcRenderer.invoke('file:save-binary', data),
  copyText: value => ipcRenderer.invoke('clipboard:write', value),
  openExternal: url => ipcRenderer.invoke('external:open', url),
  openAuthPortal: () => ipcRenderer.invoke('auth:open-portal'),
  saveProjectArchive: bundle => ipcRenderer.invoke('project:export-zip', bundle),
  runApprovedCommand: command => ipcRenderer.invoke('computer:run-command', command),
  onAuthCallback: callback => {
    const listener = (_, payload) => callback(payload);
    ipcRenderer.on('nova:auth-callback', listener);
    return () => ipcRenderer.removeListener('nova:auth-callback', listener);
  },
  openProject: () => ipcRenderer.invoke('project:open'),
  listProjectFiles: () => ipcRenderer.invoke('project:list'),
  readProjectFile: relativePath => ipcRenderer.invoke('project:read', relativePath),
  saveProjectFile: data => ipcRenderer.invoke('project:save', data),
  runTerminal: command => ipcRenderer.invoke('terminal:run', command),
  attachTerminal: id => ipcRenderer.invoke('terminal:attach', id),
  writeTerminal: data => ipcRenderer.invoke('terminal:write', data),
  stopTerminal: id => ipcRenderer.invoke('terminal:stop', id),
  onTerminalData: callback => {
    const listener = (_, payload) => callback(payload);
    ipcRenderer.on('nova:terminal-data', listener);
    return () => ipcRenderer.removeListener('nova:terminal-data', listener);
  }
});
