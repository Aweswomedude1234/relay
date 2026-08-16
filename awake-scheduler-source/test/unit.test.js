'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn, exec } = require('child_process');

const { createAwakeManager } = require('../lib/awake');
const scheduler = require('../lib/scheduler');
const { TaskStore } = require('../lib/taskstore');
const claudeRunner = require('../lib/claudeRunner');
const processDetect = require('../lib/processDetect');
const macos = require('../platform/macos');
const windows = require('../platform/windows');

// ---- datetime parsing ----
test('parseLocalDateTime parses datetime-local as local time', () => {
  const t = scheduler.parseLocalDateTime('2026-01-09T08:05');
  assert.ok(!isNaN(t));
  assert.strictEqual(new Date(t).getHours(), 8);
});
test('parseLocalDateTime rejects junk', () => {
  assert.ok(isNaN(scheduler.parseLocalDateTime('not-a-date')));
  assert.ok(isNaN(scheduler.parseLocalDateTime('')));
});

// ---- schedule validation ----
test('validateSchedule requires a prompt', () => {
  const r = scheduler.validateSchedule({ prompt: '   ', runAtLocal: '2026-01-09T08:05' });
  assert.strictEqual(r.ok, false);
});
test('validateSchedule requires a valid time', () => {
  const r = scheduler.validateSchedule({ prompt: 'hi', runAtLocal: 'bad' });
  assert.strictEqual(r.ok, false);
});
test('validateSchedule normalises a good input', () => {
  const r = scheduler.validateSchedule({ prompt: ' do it ', runAtLocal: '2026-01-09T08:05', mode: 'wake', skipPerms: true });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.value.prompt, 'do it');
  assert.strictEqual(r.value.mode, 'wake');
  assert.strictEqual(r.value.skipPerms, true);
});

// ---- duplicate scheduling prevention ----
test('isDuplicate blocks identical scheduled task', () => {
  const existing = [{ status: 'scheduled', type: 'claude-schedule', prompt: 'a', cwd: '/x', runAt: 1000 }];
  const cand = { prompt: 'a', cwd: '/x', runAt: 1000 };
  assert.strictEqual(scheduler.isDuplicate(existing, cand), true);
});
test('isDuplicate allows different time', () => {
  const existing = [{ status: 'scheduled', type: 'claude-schedule', prompt: 'a', cwd: '/x', runAt: 1000 }];
  assert.strictEqual(scheduler.isDuplicate(existing, { prompt: 'a', cwd: '/x', runAt: 2000 }), false);
});
test('isDuplicate ignores completed tasks', () => {
  const existing = [{ status: 'completed', type: 'claude-schedule', prompt: 'a', cwd: '/x', runAt: 1000 }];
  assert.strictEqual(scheduler.isDuplicate(existing, { prompt: 'a', cwd: '/x', runAt: 1000 }), false);
});

// ---- due detection ----
test('dueTasks returns only scheduled tasks at or before now', () => {
  const tasks = [
    { id: '1', status: 'scheduled', runAt: 100 },
    { id: '2', status: 'scheduled', runAt: 5000 },
    { id: '3', status: 'completed', runAt: 50 }
  ];
  const due = scheduler.dueTasks(tasks, 1000).map((t) => t.id);
  assert.deepStrictEqual(due, ['1']);
});

// ---- process detection ----
test('parsePs extracts process names', () => {
  const names = processDetect.parsePs('node\n/usr/bin/claude\n  Google Chrome\n\n');
  assert.deepStrictEqual(names, ['node', '/usr/bin/claude', 'Google Chrome']);
});
test('parseTasklist extracts image names from CSV', () => {
  const names = processDetect.parseTasklist('"claude.cmd","1","Console","1","20 K"\r\n"node.exe","2","Console","1","80 K"\r\n');
  assert.deepStrictEqual(names, ['claude.cmd', 'node.exe']);
});
test('matchProcesses matches case-insensitively on path or basename', () => {
  const names = ['/Applications/Visual Studio Code.app/Contents/MacOS/Electron', 'node', '/usr/bin/claude'];
  assert.deepStrictEqual(processDetect.matchProcesses(names, 'claude'), ['/usr/bin/claude']);
  assert.deepStrictEqual(processDetect.matchProcesses(names, 'node'), ['node']);
  assert.strictEqual(processDetect.matchProcesses(names, 'chrome').length, 0);
  assert.strictEqual(processDetect.matchProcesses(names, '   ').length, 0);
});
test('classify reports app-detected without overclaiming task completion', () => {
  const c = processDetect.classify('claude', ['/usr/bin/claude']);
  assert.strictEqual(c.appDetected, true);
  assert.match(c.note, /cannot be confirmed without app integration/);
  const c2 = processDetect.classify('claude', []);
  assert.strictEqual(c2.appDetected, false);
  assert.match(c2.note, /Sleep is allowed/);
});

// ---- claude argument construction ----
test('buildArgs is just -p by default', () => {
  assert.deepStrictEqual(claudeRunner.buildArgs({}), ['-p']);
});
test('buildArgs adds flags and skip-perms', () => {
  assert.deepStrictEqual(
    claudeRunner.buildArgs({ flags: '--max-turns 5', skipPerms: true }),
    ['-p', '--max-turns', '5', '--dangerously-skip-permissions']
  );
});

// ---- completion / failure / cancel status mapping ----
test('statusFromExit maps exit 0 to completed', () => {
  assert.strictEqual(claudeRunner.statusFromExit({ code: 0 }, false), 'completed');
});
test('statusFromExit maps non-zero to failed', () => {
  assert.strictEqual(claudeRunner.statusFromExit({ code: 2 }, false), 'failed');
});
test('statusFromExit maps spawn error to failed', () => {
  assert.strictEqual(claudeRunner.statusFromExit({ code: null, error: new Error('x') }, false), 'failed');
});
test('statusFromExit maps cancellation to cancelled regardless of code', () => {
  assert.strictEqual(claudeRunner.statusFromExit({ code: 0 }, true), 'cancelled');
});

// ---- checkAvailable ----
test('checkAvailable reports missing claude with the required message', async () => {
  const fakeExec = (cmd, cb) => cb(new Error('not found'), '', '');
  const r = await claudeRunner.checkAvailable(fakeExec, 'darwin');
  assert.strictEqual(r.available, false);
  assert.match(r.message, /Claude Code was not found/);
});
test('checkAvailable reports found claude path', async () => {
  const fakeExec = (cmd, cb) => cb(null, '/usr/local/bin/claude\n', '');
  const r = await claudeRunner.checkAvailable(fakeExec, 'darwin');
  assert.strictEqual(r.available, true);
  assert.strictEqual(r.path, '/usr/local/bin/claude');
});

// ---- sleep-prevention state transitions (fake blocker) ----
function fakeBlocker() {
  const started = new Set();
  let n = 0;
  return {
    ids: started,
    start(type) { const id = ++n; started.add(id); return id; },
    stop(id) { started.delete(id); },
    isStarted(id) { return started.has(id); }
  };
}
test('awake manager reference counts system and display blockers', () => {
  const b = fakeBlocker();
  const a = createAwakeManager(b);
  assert.strictEqual(a.state().active, false);

  a.add('run:1', { display: false, reason: 'Claude Code task running' });
  let s = a.state();
  assert.strictEqual(s.active, true);
  assert.strictEqual(s.systemBlockerActive, true);
  assert.strictEqual(s.displayBlockerActive, false);
  assert.strictEqual(s.reason, 'Claude Code task running');

  a.add('manual', { display: true, reason: 'Manual keep-awake' });
  s = a.state();
  assert.strictEqual(s.displayBlockerActive, true);
  assert.strictEqual(s.reason, 'Manual keep-awake');

  a.remove('manual');
  s = a.state();
  assert.strictEqual(s.active, true, 'still held by run:1');
  assert.strictEqual(s.displayBlockerActive, false);

  a.remove('run:1');
  s = a.state();
  assert.strictEqual(s.active, false);
  assert.strictEqual(s.systemBlockerActive, false);
  assert.strictEqual(b.ids.size, 0, 'all OS blockers released');
});

// ---- task history persistence ----
test('TaskStore adds, updates, appends output, persists and reloads', () => {
  const file = path.join(os.tmpdir(), 'tasks-test-' + Date.now() + '.json');
  const s1 = new TaskStore(file, fs);
  s1.load();
  const t = s1.add({ type: 'command', name: 'echo hi', status: 'running', output: '' });
  s1.appendOutput(t.id, 'hello');
  s1.update(t.id, { status: 'completed', exitCode: 0 });

  const s2 = new TaskStore(file, fs);
  s2.load();
  const loaded = s2.get(t.id);
  assert.ok(loaded);
  assert.strictEqual(loaded.status, 'completed');
  assert.strictEqual(loaded.exitCode, 0);
  assert.strictEqual(loaded.output, 'hello');

  assert.strictEqual(s2.remove(t.id), true);
  const s3 = new TaskStore(file, fs);
  s3.load();
  assert.strictEqual(s3.get(t.id), null);
  fs.unlinkSync(file);
});
test('TaskStore caps stored output', () => {
  const file = path.join(os.tmpdir(), 'tasks-cap-' + Date.now() + '.json');
  const s = new TaskStore(file, fs);
  const t = s.add({ type: 'command', name: 'big', output: '' });
  s.appendOutput(t.id, 'x'.repeat(300 * 1024));
  assert.strictEqual(s.get(t.id).output.length, 200 * 1024);
  fs.unlinkSync(file);
});

// ---- platform wake date formatting ----
test('macOS pmset date format zero-pads', () => {
  const d = new Date(2026, 0, 9, 8, 5, 3);
  assert.strictEqual(macos.formatPmsetDate(d), '01/09/2026 08:05:03');
});
test('Windows scheduled-task trigger format is local ISO', () => {
  const d = new Date(2026, 0, 9, 8, 5, 3);
  assert.strictEqual(windows.formatTaskTrigger(d), '2026-01-09T08:05:03');
});
test('platform selector returns the right module', () => {
  const { getPlatform } = require('../platform');
  assert.strictEqual(getPlatform('darwin').platform, 'darwin');
  assert.strictEqual(getPlatform('win32').platform, 'win32');
  assert.match(getPlatform('linux').sleepPreventionApi, /powerSaveBlocker/);
});
