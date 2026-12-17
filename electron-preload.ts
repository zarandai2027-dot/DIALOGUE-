import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  activationCopyCode: () => ipcRenderer.invoke('activation:copy-code'),
  activationRequestLicense: () => ipcRenderer.invoke('activation:request-license'),
  activationSelectLicense: () => ipcRenderer.invoke('activation:select-license'),
  activationExit: () => ipcRenderer.invoke('activation:exit'),
  onActivationDetails: (callback: (machineCode: string) => void) => {
    ipcRenderer.once('activation:details', (_event, code: string) => callback(code));
    ipcRenderer.send('activation:ready');
  },
  // Config management
  openExternal: (destination: string) => ipcRenderer.invoke('open-external', destination),
  sendContactEmail: (message: { name: string; email: string; subject: string; message: string }) =>
    ipcRenderer.invoke('send-contact-email', message),
  checkForUpdate: () => ipcRenderer.invoke('check-for-update'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (config: any) => ipcRenderer.invoke('save-config', config),
  
  // Gemini API Key
  setGeminiKey: (key: string) => ipcRenderer.invoke('set-gemini-key', key),
  getGeminiKey: () => ipcRenderer.invoke('get-gemini-key'),
  keyVaultList: () => ipcRenderer.invoke('key-vault:list'),
  keyVaultSave: (provider: string, name: string, key: string) => ipcRenderer.invoke('key-vault:save', provider, name, key),
  keyVaultSelect: (id: string) => ipcRenderer.invoke('key-vault:select', id),
  keyVaultRemove: (id: string) => ipcRenderer.invoke('key-vault:remove', id),
  
  // File dialogs
  openDialog: (options: any) => ipcRenderer.invoke('dialog-open', options),
  saveDialog: (options: any) => ipcRenderer.invoke('dialog-save', options),
  
  // Audio file save
  saveAudioFile: (data: number[], filename: string, directory: string) => 
    ipcRenderer.invoke('save-audio-file', data, filename, directory),
  
  // Dev tools
  openDevTools: () => ipcRenderer.invoke('open-dev-tools'),
  
  // Update handling
  onUpdateAvailable: (callback: any) => ipcRenderer.on('update-available', callback),
  onUpdateDownloaded: (callback: any) => ipcRenderer.on('update-downloaded', callback),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  removeUpdateListener: (channel: string) => ipcRenderer.removeAllListeners(channel),
});

