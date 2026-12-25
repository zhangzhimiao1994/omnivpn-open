/**
 * Electron 安全 Preload 脚本（纯开源非商业中性版）
 */
const { contextBridge, ipcRenderer } = require('electron');

const bridge = {
  getPlatform: () => (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'),
  getState: () => ipcRenderer.invoke('omni:getState'),
  connect: (params) => ipcRenderer.invoke('omni:connect', params),
  disconnect: () => ipcRenderer.invoke('omni:disconnect'),
  selectNode: (nodeId) => ipcRenderer.invoke('omni:selectNode', nodeId),
  selectChain: (chainId) => ipcRenderer.invoke('omni:selectChain', chainId),
  setProxyMode: (mode) => ipcRenderer.invoke('omni:setProxyMode', mode),
  toggleSystemProxy: (enabled) => ipcRenderer.invoke('omni:toggleSystemProxy', enabled),
  toggleTunMode: (enabled) => ipcRenderer.invoke('omni:toggleTunMode', enabled),
  importContent: (rawText, subName, subUrl) => ipcRenderer.invoke('omni:importContent', rawText, subName, subUrl),
  importSubscriptionUrl: (url, name) => ipcRenderer.invoke('omni:importSubscriptionUrl', url, name),
  refreshSubscription: (subId) => ipcRenderer.invoke('omni:refreshSubscription', subId),
  upsertNode: (node) => ipcRenderer.invoke('omni:upsertNode', node),
  deleteNode: (nodeId) => ipcRenderer.invoke('omni:deleteNode', nodeId),
  deleteSubscription: (subId) => ipcRenderer.invoke('omni:deleteSubscription', subId),
  updateSubStorePipeline: (cfg) => ipcRenderer.invoke('omni:updateSubStorePipeline', cfg),
  exportNodes: (fmt) => ipcRenderer.invoke('omni:exportNodes', fmt),
  testNodeLatency: (nodeId) => ipcRenderer.invoke('omni:testNodeLatency', nodeId),
  testAllNodes: () => ipcRenderer.invoke('omni:testAllNodes'),
  testNodeSpeed: (nodeId) => ipcRenderer.invoke('omni:testNodeSpeed', nodeId),
  cleanDeadNodes: () => ipcRenderer.invoke('omni:cleanDeadNodes'),
  checkConnectivity: () => ipcRenderer.invoke('omni:checkConnectivity'),
  saveProxyGroups: (groups) => ipcRenderer.invoke('omni:saveProxyGroups', groups),
  saveRules: (rules) => ipcRenderer.invoke('omni:saveRules', rules),
  saveScenarios: (scenarios) => ipcRenderer.invoke('omni:saveScenarios', scenarios),
  saveRewrites: (rewrites) => ipcRenderer.invoke('omni:saveRewrites', rewrites),
  saveChains: (chains) => ipcRenderer.invoke('omni:saveChains', chains),
  saveOverrideScripts: (scripts) => ipcRenderer.invoke('omni:saveOverrideScripts', scripts),
  saveSettings: (settings) => ipcRenderer.invoke('omni:saveSettings', settings),
  exportFullBackup: () => ipcRenderer.invoke('omni:exportFullBackup'),
  importFullBackup: (jsonText) => ipcRenderer.invoke('omni:importFullBackup', jsonText),
  listCores: () => ipcRenderer.invoke('omni:listCores'),
  downloadCore: (core) => ipcRenderer.invoke('omni:downloadCore', core),
  setCoreBinaryPath: (core, p) => ipcRenderer.invoke('omni:setCoreBinaryPath', core, p),
  previewCompiledConfig: () => ipcRenderer.invoke('omni:previewCompiledConfig'),
  getConnections: () => ipcRenderer.invoke('omni:getConnections'),
  closeConnection: (id) => ipcRenderer.invoke('omni:closeConnection', id),
  getRecentLogs: () => ipcRenderer.invoke('omni:getRecentLogs'),
  clearLogs: () => ipcRenderer.invoke('omni:clearLogs'),
  onLog: (cb) => {
    const handler = (_evt, line) => cb(line);
    ipcRenderer.on('omni:log', handler);
    return () => ipcRenderer.removeListener('omni:log', handler);
  },
  onStatus: (cb) => {
    const handler = (_evt, status) => cb(status);
    ipcRenderer.on('omni:status', handler);
    return () => ipcRenderer.removeListener('omni:status', handler);
  },
  askAi: (prompt) => ipcRenderer.invoke('omni:askAi', prompt),
  runDiagnostics: () => ipcRenderer.invoke('omni:runDiagnostics'),
  testAiConnection: (cfg) => ipcRenderer.invoke('omni:testAiConnection', cfg),
  syncPush: () => ipcRenderer.invoke('omni:syncPush'),
  syncPull: () => ipcRenderer.invoke('omni:syncPull'),
  checkAppUpdate: () => ipcRenderer.invoke('omni:checkAppUpdate'),
  downloadAndInstallUpdate: (info) => ipcRenderer.invoke('omni:downloadAndInstallUpdate', info),
  cancelUpdateDownload: () => ipcRenderer.invoke('omni:cancelUpdateDownload'),
  onUpdateProgress: (cb) => {
    const handler = (_evt, p) => cb(p);
    ipcRenderer.on('omni:update-progress', handler);
    return () => ipcRenderer.removeListener('omni:update-progress', handler);
  },
  getMitmStatus: () => ipcRenderer.invoke('omni:getMitmStatus'),
  toggleMitm: (enabled) => ipcRenderer.invoke('omni:toggleMitm', enabled),
  generateMitmCa: () => ipcRenderer.invoke('omni:generateMitmCa'),
  exportMitmCaPem: () => ipcRenderer.invoke('omni:exportMitmCaPem'),
  getTailscaleStatus: () => ipcRenderer.invoke('omni:getTailscaleStatus'),
  tailscaleToggle: (up, authKey) => ipcRenderer.invoke('omni:tailscaleToggle', up, authKey),
  tailscaleSetExitNode: (ip) => ipcRenderer.invoke('omni:tailscaleSetExitNode', ip),
  tailscaleSetAcceptRoutes: (accept) => ipcRenderer.invoke('omni:tailscaleSetAcceptRoutes', accept),
  installTailscale: () => ipcRenderer.invoke('omni:installTailscale'),
  onTailscaleInstallProgress: (cb) => {
    const handler = (_evt, p) => cb(p);
    ipcRenderer.on('omni:tailscale-install-progress', handler);
    return () => ipcRenderer.removeListener('omni:tailscale-install-progress', handler);
  },
};

contextBridge.exposeInMainWorld('omniBridge', bridge);
