'use strict';

// Pure scheduling helpers. No side effects, no Electron, no timers.
// The orchestration (spawning, awake holds, timers) lives in main.js.

// Parse a datetime-local string ("YYYY-MM-DDTHH:mm") as local time.
function parseLocalDateTime(value) {
  if (!value || typeof value !== 'string') return NaN;
  const t = new Date(value).getTime();
  return t;
}

function validateSchedule(input) {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Missing schedule input.' };
  }
  const prompt = (input.prompt || '').trim();
  if (!prompt) return { ok: false, error: 'Enter a prompt.' };

  const runAt = parseLocalDateTime(input.runAtLocal);
  if (isNaN(runAt)) return { ok: false, error: 'Choose a valid date and time.' };

  const mode = input.mode === 'wake' ? 'wake' : 'stayAwake';
  return {
    ok: true,
    value: {
      prompt,
      cwd: (input.cwd || '').trim(),
      runAt,
      mode,
      flags: (input.flags || '').trim(),
      skipPerms: !!input.skipPerms,
      keepDisplay: !!input.keepDisplay
    }
  };
}

// Duplicate prevention: a still-scheduled task with the same prompt, working
// directory and run time is considered a duplicate.
function isDuplicate(existingTasks, candidate) {
  return existingTasks.some((t) =>
    t.status === 'scheduled' &&
    t.type === 'claude-schedule' &&
    (t.prompt || '').trim() === candidate.prompt.trim() &&
    (t.cwd || '').trim() === candidate.cwd.trim() &&
    Number(t.runAt) === Number(candidate.runAt)
  );
}

// Which scheduled tasks are due at the given moment.
function dueTasks(tasks, now) {
  return tasks.filter((t) => t.status === 'scheduled' && Number(t.runAt) <= now);
}

module.exports = {
  parseLocalDateTime,
  validateSchedule,
  isDuplicate,
  dueTasks
};
