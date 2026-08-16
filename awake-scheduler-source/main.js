'use strict';

const { app, BrowserWindow, ipcMain, powerSaveBlocker, powerMonitor, dialog } = require('electron');
const { exec, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const { createAwakeManager } = require('./lib/awake');
const scheduler = require('./lib/scheduler');
const { TaskStore } = require('./lib/taskstore');
const claudeRunner = require('./lib/claudeRunner');
const processDetect = require('./lib/processDetect');
const platformApi = require('./platform').getPlatform();

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

let mainWindow = null;
let store = null;
const awake = createAwakeManager(powerSaveBlocker);

const runningChildren = new Map(); // taskId -> ChildProcess
const cancelling = new Set();

const live = {
  watch: { active: false, query: '', appDetected: false, matchCount: 0, sample: [], note: '', keepDisplay: false },
  manual: { active: false, keepDisplay: false },
  claude: { available: false, path: '', message: 'Checking for Claude Code...' }
};

function activeTask() {
  const running = store.all().filter((t) => t.status === 'running' || t.status === 'starting');
  running.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  return running[0] || null;
}

function snapshot() {
  const at = activeTask();
  return {
    platform: process.platform,
    sleepPreventionApi: platformApi.sleepPreventionApi,
    permissionHint: platformApi.permissionHint(),
    claude: live.claude,
    awake: awake.state(),
    watch: live.watch,
    manual: live.manual,
    tasks: store.all(),
    activeTaskId: at ? at.id : null
  };
}

function sync() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sync', JSON.parse(JSON.stringify(snapshot())));
  }
}

function pushLog(line) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('log', String(line));
}

async function refreshClaude() {
  live.claude = await claudeRunner.checkAvailable(exec, process.platform);
  sync();
}

function manualStart(keepDisplay) {
  live.manual.active = true;
  live.manual.keepDisplay = !!keepDisplay;
  awake.add('manual', { display: !!keepDisplay, reason: 'Manual keep-awake' });
  sync();
}
function manualStop() {
  live.manual.active = false;
  awake.remove('manual');
  sync();
}

let watchInterval = null;
let watchMiss = 0;

function startWatch(query, keepDisplay) {
  stopWatch();
  live.watch.active = true;
  live.watch.query = query;
  live.watch.keepDisplay = !!keepDisplay;
  watchMiss = 0;
  const tick = async () => {
    if (!live.watch.active) return;
    const names = await processDetect.listProcesses(process.platform, exec);
    const matches = processDetect.matchProcesses(names, live.watch.query);
    const info = processDetect.classify(live.watch.query, matches);
    live.watch.appDetected = info.appDetected;
    live.watch.matchCount = info.matchCount;
    live.watch.sample = info.sample;
    live.watch.note = info.note;
    if (info.appDetected) {
      watchMiss = 0;
      awake.add('watch', { display: live.watch.keepDisplay, reason: 'Process "' + live.watch.query + '" running' });
    } else {
      watchMiss += 1;
      if (watchMiss >= 2) awake.remove('watch');
    }
    sync();
  };
  tick();
  watchInterval = setInterval(tick, 5000);
  sync();
}

function stopWatch() {
  if (watchInterval) { clearInterval(watchInterval); watchInterval = null; }
  live.watch.active = false;
  live.watch.appDetected = false;
  live.watch.matchCount = 0;
  live.watch.sample = [];
  live.watch.note = '';
  awake.remove('watch');
  sync();
}

function runCommand(command, cwd, keepDisplay) {
  if (!command || !command.trim()) return;
  const task = store.add({
    type: 'command', name: command.trim(), source: 'Manual command',
    cwd: (cwd || '').trim(), status: 'running', startedAt: Date.now(), endedAt: null,
    pid: null, exitCode: null, signal: null, output: ''
  });
  const opts = { shell: true, windowsHide: true };
  if (task.cwd) opts.cwd = task.cwd;
  let child;
  try { child = spawn(command, opts); }
  catch (e) {
    store.update(task.id, { status: 'failed', endedAt: Date.now(), output: 'Failed to start: ' + e.message });
    sync(); return;
  }
  runningChildren.set(task.id, child);
  store.update(task.id, { pid: child.pid || null });
  awake.add('cmd:' + task.id, { display: keepDisplay, reason: 'Command running: ' + task.name });
  sync();
  const append = (buf) => { store.appendOutput(task.id, buf.toString()); sync(); };
  if (child.stdout) child.stdout.on('data', append);
  if (child.stderr) child.stderr.on('data', append);
  child.on('error', (e) => { store.appendOutput(task.id, '\n[error] ' + e.message + '\n'); });
  child.on('exit', (code, signal) => {
    runningChildren.delete(task.id);
    awake.remove('cmd:' + task.id);
    const wasCancelled = cancelling.has(task.id); if (wasCancelled) cancelling.delete(task.id);
    const status = claudeRunner.statusFromExit({ code }, wasCancelled);
    store.appendOutput(task.id, '\n[finished] exit code ' + code + (signal ? ' signal ' + signal : '') + '\n');
    store.update(task.id, { status, endedAt: Date.now(), exitCode: code, signal: signal || null });
    sync();
  });
}

function addSchedule(input) {
  const v = scheduler.validateSchedule(input);
  if (!v.ok) return { ok: false, error: v.error };
  if (scheduler.isDuplicate(store.all(), v.value)) {
    return { ok: false, error: 'An identical task is already scheduled for that time.' };
  }
  const task = store.add({
    type: 'claude-schedule',
    name: v.value.prompt.split('\n')[0].slice(0, 80) || 'Claude Code task',
    source: 'Claude Code scheduled task',
    prompt: v.value.prompt, cwd: v.value.cwd, flags: v.value.flags,
    skipPerms: v.value.skipPerms, keepDisplay: v.value.keepDisplay, mode: v.value.mode,
    runAt: v.value.runAt, scheduledAt: v.value.runAt, status: 'scheduled',
    startedAt: null, endedAt: null, pid: null, exitCode: null, signal: null, output: ''
  });
  if (task.mode === 'stayAwake') {
    awake.add('stay:' + task.id, { display: task.keepDisplay, reason: 'Waiting for scheduled task' });
  } else {
    platformApi.scheduleWake(task.id, new Date(task.runAt), exec).then((r) => {
      pushLog(r.ok ? 'Wake timer set for ' + new Date(task.runAt).toLocaleString() + '.' : r.hint);
    });
  }
  sync();
  return { ok: true, id: task.id };
}

async function runScheduledTask(task) {
  if (!task || task.status !== 'scheduled') return;
  store.update(task.id, { status: 'starting', startedAt: Date.now(), output: '' });
  awake.remove('stay:' + task.id);
  awake.add('run:' + task.id, { display: task.keepDisplay, reason: 'Claude Code task running' });
  platformApi.cancelWake(task.id, exec);
  sync();

  const avail = await claudeRunner.checkAvailable(exec, process.platform);
  live.claude = avail;
  if (!avail.available) {
    store.appendOutput(task.id, avail.message + '\n');
    store.update(task.id, { status: 'failed', endedAt: Date.now(), exitCode: null });
    awake.remove('run:' + task.id);
    sync();
    return;
  }

  const child = claudeRunner.run(
    task,
    { spawn, platform: process.platform, env: process.env },
    {
      onStart: (pid) => { store.update(task.id, { pid, status: 'running' }); sync(); },
      onData: (chunk) => { store.appendOutput(task.id, chunk); sync(); },
      onExit: ({ code, signal, error }) => {
        runningChildren.delete(task.id);
        awake.remove('run:' + task.id);
        const wasCancelled = cancelling.has(task.id); if (wasCancelled) cancelling.delete(task.id);
        const status = claudeRunner.statusFromExit({ code, error }, wasCancelled);
        if (error) store.appendOutput(task.id, '\n[error] ' + error.message + '\n');
        else store.appendOutput(task.id, '\n[finished] exit code ' + code + (signal ? ' signal ' + signal : '') + '\n');
        store.update(task.id, { status, endedAt: Date.now(), exitCode: (code === undefined ? null : code), signal: signal || null });
        sync();
      }
    }
  );
  if (child) runningChildren.set(task.id, child);
}

function cancelTask(id) {
  const task = store.get(id);
  if (!task) return;
  const child = runningChildren.get(id);
  if (child) {
    cancelling.add(id);
    try { if (IS_WIN) exec('taskkill /pid ' + child.pid + ' /T /F'); else child.kill('SIGTERM'); }
    catch (e) { /* ignore */ }
  } else if (task.status === 'scheduled') {
    store.update(id, { status: 'cancelled', endedAt: Date.now() });
  }
  awake.remove('stay:' + id);
  awake.remove('run:' + id);
  awake.remove('cmd:' + id);
  platformApi.cancelWake(id, exec);
  sync();
}

function removeTask(id) {
  cancelTask(id);
  store.remove(id);
  sync();
}

function checkDue() {
  const due = scheduler.dueTasks(store.all(), Date.now());
  for (const t of due) runScheduledTask(t);
}

function rearm() {
  const now = Date.now();
  for (const t of store.all()) {
    if (t.status === 'running' || t.status === 'starting') {
      store.update(t.id, { status: 'failed', endedAt: t.endedAt || now, output: (t.output || '') + '\n[interrupted] app was closed before this finished.\n' });
    }
  }
  for (const t of store.all()) {
    if (t.status !== 'scheduled') continue;
    if (t.runAt > now) {
      if (t.mode === 'stayAwake') awake.add('stay:' + t.id, { display: t.keepDisplay, reason: 'Waiting for scheduled task' });
      else platformApi.scheduleWake(t.id, new Date(t.runAt), exec);
    }
  }
}

function registerIpc() {
  ipcMain.handle('get-state', () => JSON.parse(JSON.stringify(snapshot())));
  ipcMain.handle('awake:start', (e, keepDisplay) => manualStart(keepDisplay));
  ipcMain.handle('awake:stop', () => manualStop());
  ipcMain.handle('watch:start', (e, p) => startWatch((p.query || '').trim(), !!p.keepDisplay));
  ipcMain.handle('watch:stop', () => stopWatch());
  ipcMain.handle('command:run', (e, p) => runCommand(p.command || '', p.cwd || '', !!p.keepDisplay));
  ipcMain.handle('schedule:add', (e, p) => addSchedule(p));
  ipcMain.handle('task:cancel', (e, id) => cancelTask(id));
  ipcMain.handle('task:remove', (e, id) => removeTask(id));
  ipcMain.handle('task:runNow', (e, id) => { const t = store.get(id); if (t && t.status === 'scheduled') runScheduledTask(t); });
  ipcMain.handle('claude:recheck', () => refreshClaude());
  ipcMain.handle('pick-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    return (res.canceled || !res.filePaths.length) ? '' : res.filePaths[0];
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1000, height: 820, minWidth: 760, minHeight: 620,
    title: 'Relay', backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.webContents.on('did-finish-load', () => sync());
}

let dueInterval = null;

app.whenReady().then(() => {
  store = new TaskStore(path.join(app.getPath('userData'), 'tasks.json'), fs);
  store.load();
  registerIpc();
  createWindow();
  rearm();
  refreshClaude();
  checkDue();
  dueInterval = setInterval(checkDue, 15000);
  powerMonitor.on('resume', () => setTimeout(checkDue, 2000));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (!IS_MAC) app.quit(); });

app.on('before-quit', () => {
  if (dueInterval) clearInterval(dueInterval);
  if (watchInterval) clearInterval(watchInterval);
  for (const [id, child] of runningChildren.entries()) {
    try { if (IS_WIN) exec('taskkill /pid ' + child.pid + ' /T /F'); else child.kill('SIGTERM'); } catch (e) { /* ignore */ }
  }
  awake.clear();
  if (store) store.save();
});
