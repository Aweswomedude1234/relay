'use strict';

// macOS-specific behaviour, isolated from the rest of the app.

function two(n) { return String(n).padStart(2, '0'); }

// pmset expects: MM/dd/yyyy HH:mm:ss
function formatPmsetDate(date) {
  return `${two(date.getMonth() + 1)}/${two(date.getDate())}/${date.getFullYear()} ` +
    `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

module.exports = {
  platform: 'darwin',
  sleepPreventionApi: 'IOPMAssertion via Electron powerSaveBlocker (prevent-app-suspension)',
  formatPmsetDate,

  // Schedule an OS wake. Requires root. execFn mirrors child_process.exec.
  scheduleWake(id, date, execFn) {
    return new Promise((resolve) => {
      const when = formatPmsetDate(date);
      const command = `pmset schedule wake "${when}"`;
      execFn(command, (err) => {
        if (err) {
          resolve({
            ok: false,
            command,
            hint: `Scheduled wake needs root. Run this once in Terminal: sudo ${command}`
          });
        } else {
          resolve({ ok: true, command });
        }
      });
    });
  },

  // pmset has no clean per-item cancel without parsing the schedule list; the
  // one-off wake is harmless if left in place, so this is a no-op.
  cancelWake() {
    return Promise.resolve({ ok: true });
  },

  permissionHint() {
    return 'Sleep prevention needs no permissions. Scheduled wake from sleep uses pmset and needs root (sudo) the first time.';
  }
};
