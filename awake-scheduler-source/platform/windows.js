'use strict';

// Windows-specific behaviour, isolated from the rest of the app.

function two(n) { return String(n).padStart(2, '0'); }

// Scheduled-task trigger expects local ISO without timezone: YYYY-MM-DDTHH:mm:ss
function formatTaskTrigger(date) {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T` +
    `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

function taskName(id) {
  return `AwakeSchedulerWake_${id}`;
}

module.exports = {
  platform: 'win32',
  sleepPreventionApi: 'SetThreadExecutionState (ES_SYSTEM_REQUIRED) via Electron powerSaveBlocker',
  formatTaskTrigger,
  taskName,

  // Register a one-off wake-to-run scheduled task. Requires administrator.
  scheduleWake(id, date, execFn) {
    return new Promise((resolve) => {
      const at = formatTaskTrigger(date);
      const name = taskName(id);
      const ps = [
        `$t = New-ScheduledTaskTrigger -Once -At '${at}';`,
        `$s = New-ScheduledTaskSettingsSet -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries;`,
        `$a = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c exit';`,
        `Register-ScheduledTask -TaskName '${name}' -Trigger $t -Settings $s -Action $a -Force`
      ].join(' ');
      const command = `powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`;
      execFn(command, (err) => {
        if (err) {
          resolve({
            ok: false,
            command,
            hint: 'Scheduled wake needs administrator rights. Run the app as administrator to allow wake from sleep.'
          });
        } else {
          resolve({ ok: true, command });
        }
      });
    });
  },

  cancelWake(id, execFn) {
    return new Promise((resolve) => {
      execFn(`schtasks /Delete /TN "${taskName(id)}" /F`, () => resolve({ ok: true }));
    });
  },

  permissionHint() {
    return 'Sleep prevention needs no permissions. Scheduled wake from sleep registers a wake-to-run task and needs the app to run as administrator.';
  }
};
