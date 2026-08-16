'use strict';

// Builds and runs `claude -p` with the prompt delivered on stdin so there is
// no shell quoting of prompt text. Dependencies (spawn, exec) are injected so
// the logic can be tested with a stand-in binary.

function buildArgs(task) {
  const args = ['-p'];
  if (task.flags && String(task.flags).trim()) {
    for (const part of String(task.flags).trim().split(/\s+/)) args.push(part);
  }
  if (task.skipPerms) args.push('--dangerously-skip-permissions');
  return args;
}

// Verify the claude binary exists on PATH. execFn(cmd, cb) mirrors child_process.exec.
function checkAvailable(execFn, platform) {
  return new Promise((resolve) => {
    const probe = platform === 'win32' ? 'where claude' : 'command -v claude || which claude';
    execFn(probe, (err, stdout) => {
      const path = (stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || '';
      if (err || !path) {
        resolve({ available: false, path: '', message: 'Claude Code was not found. Install Claude Code and make sure `claude` is available on PATH.' });
      } else {
        resolve({ available: true, path });
      }
    });
  });
}

// Run a claude task. deps: { spawn, platform, env }.
// callbacks: onStart(pid), onData(chunk), onExit({ code, signal }).
// Returns the child process (so the caller can cancel it).
function run(task, deps, callbacks) {
  const args = buildArgs(task);
  const opts = {
    shell: deps.platform === 'win32', // resolve claude.cmd on Windows
    windowsHide: true,
    env: deps.env
  };
  if (task.cwd && String(task.cwd).trim()) opts.cwd = String(task.cwd).trim();

  let child;
  try {
    child = deps.spawn('claude', args, opts);
  } catch (e) {
    callbacks.onExit({ code: null, signal: null, error: e });
    return null;
  }

  if (callbacks.onStart) callbacks.onStart(child.pid || null);

  // Deliver the prompt via stdin. Multi-line and quoted text pass through
  // untouched because nothing is interpolated into a shell string.
  try {
    if (child.stdin) {
      child.stdin.write(task.prompt || '');
      child.stdin.end();
    }
  } catch (e) { /* ignore broken pipe */ }

  const onData = (buf) => callbacks.onData(buf.toString());
  if (child.stdout) child.stdout.on('data', onData);
  if (child.stderr) child.stderr.on('data', onData);

  child.on('error', (e) => {
    let msg = '\n[error] ' + e.message + '\n';
    if (e.code === 'ENOENT') {
      msg += 'The "claude" command was not found on PATH.\n';
    }
    callbacks.onData(msg);
  });

  child.on('exit', (code, signal) => {
    callbacks.onExit({ code, signal });
  });

  return child;
}

// Decide the final task status from how the process ended.
// Cancellation always wins; then spawn error; then exit code (0 = completed).
function statusFromExit({ code, error } = {}, cancelled) {
  if (cancelled) return 'cancelled';
  if (error) return 'failed';
  return code === 0 ? 'completed' : 'failed';
}

module.exports = { buildArgs, checkAvailable, run, statusFromExit };
