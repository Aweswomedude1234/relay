'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn, exec } = require('child_process');
const claudeRunner = require('../lib/claudeRunner');

// Create a temp dir with stand-in `claude` scripts and return an env whose PATH
// includes it, so claudeRunner.run resolves our fake binary.
function setupFakeClaude() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fakeclaude-'));
  // Normal: echo flags, then echo stdin back, exit 0.
  fs.writeFileSync(path.join(dir, 'claude'),
    '#!/usr/bin/env bash\necho "flags: $*"\necho "---PROMPT---"\ncat\necho ""\necho "---END---"\nexit 0\n', { mode: 0o755 });
  return { dir, env: Object.assign({}, process.env, { PATH: dir + path.delimiter + process.env.PATH }) };
}

test('run delivers a multi-line, quoted, special-char prompt via stdin and completes', (t, done) => {
  const { dir, env } = setupFakeClaude();
  const prompt = 'Line one.\nLine two with "double" and \'single\' quotes.\nSpecial: $VAR `backtick` & | ; < > \\ end.\nLine four.';
  let out = '';
  claudeRunner.run(
    { prompt, flags: '--max-turns 5', skipPerms: true },
    { spawn, platform: process.platform, env },
    {
      onData: (c) => { out += c; },
      onExit: ({ code }) => {
        try {
          assert.strictEqual(code, 0);
          assert.strictEqual(claudeRunner.statusFromExit({ code }, false), 'completed');
          assert.match(out, /flags: -p --max-turns 5 --dangerously-skip-permissions/);
          assert.ok(out.includes('Line two with "double" and \'single\' quotes.'), 'quotes preserved');
          assert.ok(out.includes('Special: $VAR `backtick` & | ; < > \\ end.'), 'special chars preserved verbatim (no shell interpolation)');
          assert.ok(out.includes('Line four.'), 'all lines delivered');
          fs.rmSync(dir, { recursive: true, force: true });
          done();
        } catch (e) { done(e); }
      }
    }
  );
});

test('run reports non-zero exit as failed', (t, done) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fakeclaude-'));
  fs.writeFileSync(path.join(dir, 'claude'), '#!/usr/bin/env bash\ncat >/dev/null\nexit 3\n', { mode: 0o755 });
  const env = Object.assign({}, process.env, { PATH: dir + path.delimiter + process.env.PATH });
  claudeRunner.run(
    { prompt: 'x' },
    { spawn, platform: process.platform, env },
    { onData: () => {}, onExit: ({ code }) => {
      try {
        assert.strictEqual(code, 3);
        assert.strictEqual(claudeRunner.statusFromExit({ code }, false), 'failed');
        fs.rmSync(dir, { recursive: true, force: true });
        done();
      } catch (e) { done(e); }
    } }
  );
});

test('a running task can be cancelled (terminated) and maps to cancelled', (t, done) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fakeclaude-'));
  fs.writeFileSync(path.join(dir, 'claude'), '#!/usr/bin/env bash\nsleep 30\n', { mode: 0o755 });
  const env = Object.assign({}, process.env, { PATH: dir + path.delimiter + process.env.PATH });
  const child = claudeRunner.run(
    { prompt: 'long running' },
    { spawn, platform: process.platform, env },
    { onData: () => {}, onExit: ({ code, signal }) => {
      try {
        // Terminated by signal: no successful exit code.
        assert.ok(code !== 0);
        assert.strictEqual(claudeRunner.statusFromExit({ code }, true), 'cancelled');
        fs.rmSync(dir, { recursive: true, force: true });
        done();
      } catch (e) { done(e); }
    } }
  );
  assert.ok(child && child.pid, 'child started with a pid');
  setTimeout(() => { try { child.kill('SIGTERM'); } catch (e) {} }, 300);
});

test('checkAvailable finds the fake claude on PATH (real exec)', async () => {
  const { dir, env } = setupFakeClaude();
  const execWithEnv = (cmd, cb) => exec(cmd, { env }, cb);
  const r = await claudeRunner.checkAvailable(execWithEnv, process.platform);
  assert.strictEqual(r.available, true);
  assert.ok(r.path.endsWith('claude'));
  fs.rmSync(dir, { recursive: true, force: true });
});
