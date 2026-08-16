'use strict';

const path = require('path');

// Parse `ps -A -o comm=` output (macOS / Linux).
function parsePs(stdout) {
  return String(stdout || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Parse `tasklist /FO CSV /NH` output (Windows). First CSV field is the image name.
function parseTasklist(stdout) {
  return String(stdout || '')
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(/^"([^"]+)"/);
      return m ? m[1] : '';
    })
    .filter(Boolean);
}

// Return the matching process names for a query (case-insensitive, matches on
// full path or basename).
function matchProcesses(names, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  for (const n of names) {
    const full = n.toLowerCase();
    const base = path.basename(full);
    if (full.includes(q) || base.includes(q)) out.push(n);
  }
  return out;
}

// List processes for a platform. execFn mirrors child_process.exec.
function listProcesses(platform, execFn) {
  return new Promise((resolve) => {
    const cmd = platform === 'win32' ? 'tasklist /FO CSV /NH' : 'ps -A -o comm=';
    execFn(cmd, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) return resolve([]);
      resolve(platform === 'win32' ? parseTasklist(stdout) : parsePs(stdout));
    });
  });
}

// Honest classification. We can detect that an application/process exists, but
// we cannot, without deeper integration, know that an AI "task" inside it is
// actively working. This returns both facts separately.
function classify(query, matches) {
  const appDetected = matches.length > 0;
  return {
    query,
    appDetected,
    matchCount: matches.length,
    sample: matches.slice(0, 5),
    // We treat "process present" as activity for keep-awake purposes, but we
    // label it precisely so the UI does not overstate what is known.
    activity: appDetected ? 'process-present' : 'none',
    note: appDetected
      ? `Detected ${matches.length} process(es) matching "${query}". Keeping awake while present. Whether an AI task inside it is still working cannot be confirmed without app integration.`
      : `No process matching "${query}" is running. Sleep is allowed.`
  };
}

module.exports = { parsePs, parseTasklist, matchProcesses, listProcesses, classify };
