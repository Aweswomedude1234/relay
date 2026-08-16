# Relay

A local desktop utility for macOS and Windows. It keeps your computer awake while a
task runs, and launches Claude Code prompts at a time you choose. It reports real
process state rather than a spinner, and records every run in local history.

There are no accounts, no cloud, and no analytics. Everything runs on your machine.

## What the app does

- Keeps the computer awake in three ways: manually, while a chosen process is running,
  or until a command you launch exits.
- Schedules a prompt to Claude Code for a future time. At that time it runs
  `claude -p` with the prompt delivered on stdin, keeps the computer awake, watches the
  process, captures output, detects completion or failure, then releases the machine.
- Shows a live dashboard: system state, active task, source, status, elapsed time, and
  whether sleep prevention is active and why.
- Keeps a persistent task history with timing, status, exit code, and full output.

## Installation

### macOS

1. Open the `.dmg` and drag Relay to Applications.
2. On first launch, right click the app and choose Open (unsigned builds need this once).
3. Apple Silicon and Intel builds are produced separately. Use the one for your Mac.

A signed and notarized build removes the first launch step. See Building below.

### Windows

1. Run `Relay Setup 1.0.0.exe` to install, or run the portable
  `Relay 1.0.0.exe` with no installation.
2. Windows SmartScreen may warn about an unknown publisher for unsigned builds.
   Choose More info, then Run anyway.

## Claude Code requirements

Scheduled prompts and Claude commands require Claude Code to be installed and available
on your PATH as `claude`. Install it from https://code.claude.com and confirm it works.

### How to verify Claude Code installation

- macOS or Linux: run `command -v claude` in a terminal. You should see a path.
- Windows: run `where claude` in a terminal. You should see a path.

The app checks this for you. If `claude` is not found, the dashboard shows:
"Claude Code was not found. Install Claude Code and make sure `claude` is available on
PATH." Use the Recheck button after installing.

## How to use Keep Awake

Open the Keep computer awake panel and pick a mode:

- Manual: keeps the computer awake until you press Stop.
- Task watch: enter a process name (for example `claude`, `node`, `python`, `Code`, or
  `chrome`). While a matching process is running, the computer stays awake. When it stops
  being detected for two checks in a row, the hold is released.
- Command: run a command and keep the computer awake until it exits. Output, exit code,
  start time, and finish time are recorded in history.

Each mode explains what is currently keeping the computer awake in the Sleep prevention
cell on the dashboard.

## How to schedule Claude Code

1. Enter your prompt in the Schedule panel.
2. Choose a working directory.
3. Pick a run time.
4. Choose what happens if the computer is idle before then:
   - Stay awake until then (default, most reliable).
   - Let it sleep and wake at the time (uses the operating system wake mechanism).
5. Optionally add flags, keep the display on, or turn off Skip permission prompts.
6. Press Add schedule.

At the scheduled time the app verifies Claude Code, delivers the prompt on stdin, keeps
the computer awake, runs the task, captures output, and records the result. You can Run
now or Cancel a scheduled task from history.

## How task detection works

- For a scheduled Claude run or a Command, the task is considered running only while the
  child process is alive. Completion is the process exiting. Exit code zero is Completed.
  Any other code is Failed. Cancelling terminates the process and marks it Cancelled.
- For Task watch, the app lists running processes (`ps` on macOS, `tasklist` on Windows)
  and matches your query against process names. It reports that the application is present
  but does not claim to know that work inside it is finished.

## macOS permissions

- Sleep prevention needs no special permission. It uses Electron powerSaveBlocker, which
  maps to an IOPMAssertion.
- Scheduled wake from sleep uses `pmset schedule wake`, which needs root. If it cannot set
  the wake, the app shows the exact command to run once with `sudo`.

## Windows permissions

- Sleep prevention needs no special permission. It uses SetThreadExecutionState through
  Electron powerSaveBlocker.
- Scheduled wake from sleep registers a wake to run scheduled task, which needs the app to
  run as administrator. If it cannot register the task, the app tells you.

## Limitations of browser task detection

The app cannot know whether an AI task inside a browser is still working. For a watched
application it reports three separate facts: Application detected, Task activity (a
matching process is running), and Task completion (cannot be confirmed without app
integration). It keeps the computer awake while the process is present, and it does not
pretend that an open window means a task is running or finished.

## Sleep and wake behavior

Keeping the computer awake is reliable on both systems through the operating system power
APIs. Wake from sleep is different on each platform and depends on hardware and settings.
The reliable default is Stay awake until then, which never relies on wake from sleep.

## Troubleshooting

- Claude Code not found: install it and make sure `claude` is on PATH, then press Recheck.
- A scheduled task failed immediately: open it in history and read the output. A missing
  `claude`, a bad working directory, or a non-zero exit will be shown there.
- The computer still slept: check that the app was open and that the Sleep prevention cell
  showed Active. Some corporate power policies can override application requests.
- Wake from sleep did not fire: use Stay awake until then instead, or grant the permission
  named in the panel (root on macOS, administrator on Windows).

## Architecture

- Main process (`main.js`): process management, scheduler, sleep prevention, Claude
  execution, persistence, and all operating system calls.
- Preload (`preload.js`): a narrow, safe IPC bridge. The renderer has no Node access.
- Renderer (`renderer/`): user interface only.
- Isolated logic modules (`lib/`): `awake.js`, `scheduler.js`, `taskstore.js`,
  `claudeRunner.js`, `processDetect.js`. These take their dependencies as arguments so they
  can be tested without Electron.
- Platform isolation (`platform/macos.js`, `platform/windows.js`, `platform/index.js`).

## Testing

Run the automated tests:

```
npm test
```

The suite covers datetime parsing, schedule validation and duplicate prevention, due
detection, process detection and honest classification, Claude argument construction,
stdin delivery of multiline and quoted and special character prompts, completion and
non-zero exit and cancellation, sleep prevention reference counting and state transitions,
task history persistence, and platform date formatting. The prompt delivery, completion,
and cancellation tests spawn real processes.

## Building

Install dependencies first:

```
npm install
```

Then build for a platform. Each installer must be built on or for its own operating
system.

```
npm run build:mac     # run on macOS: produces .dmg and .app for arm64 and x64
npm run build:win     # produces NSIS installer and portable .exe for x64
```

Building macOS installers requires macOS with Xcode command line tools. Signing and
notarization require an Apple Developer account. Building Windows installers on a non
Windows host requires Wine.
