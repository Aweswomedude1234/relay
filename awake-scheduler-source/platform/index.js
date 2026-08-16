'use strict';

const macos = require('./macos');
const windows = require('./windows');

function unsupported(platform) {
  return {
    platform,
    sleepPreventionApi: 'Electron powerSaveBlocker',
    scheduleWake() {
      return Promise.resolve({
        ok: false,
        command: '',
        hint: 'Scheduled wake from sleep is supported on macOS and Windows only. Use "Stay awake until then".'
      });
    },
    cancelWake() { return Promise.resolve({ ok: true }); },
    permissionHint() {
      return 'Scheduled wake from sleep is supported on macOS and Windows only.';
    }
  };
}

function getPlatform(platform = process.platform) {
  if (platform === 'darwin') return macos;
  if (platform === 'win32') return windows;
  return unsupported(platform);
}

module.exports = { getPlatform };
