'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('get-state'),
  awakeStart: (keepDisplay) => ipcRenderer.invoke('awake:start', keepDisplay),
  awakeStop: () => ipcRenderer.invoke('awake:stop'),
  watchStart: (payload) => ipcRenderer.invoke('watch:start', payload),
  watchStop: () => ipcRenderer.invoke('watch:stop'),
  commandRun: (payload) => ipcRenderer.invoke('command:run', payload),
  scheduleAdd: (payload) => ipcRenderer.invoke('schedule:add', payload),
  taskCancel: (id) => ipcRenderer.invoke('task:cancel', id),
  taskRemove: (id) => ipcRenderer.invoke('task:remove', id),
  taskRunNow: (id) => ipcRenderer.invoke('task:runNow', id),
  claudeRecheck: () => ipcRenderer.invoke('claude:recheck'),
  pickDir: () => ipcRenderer.invoke('pick-dir'),
  onSync: (cb) => ipcRenderer.on('sync', (e, s) => cb(s)),
  onLog: (cb) => ipcRenderer.on('log', (e, line) => cb(line))
});
