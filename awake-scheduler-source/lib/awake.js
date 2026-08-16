'use strict';

// Reference-counted sleep-prevention manager.
//
// The actual OS work is done by a "blocker" object with the same shape as
// Electron's powerSaveBlocker: start(type) -> id, stop(id), isStarted(id).
// Injecting it keeps this logic testable without Electron.

function createAwakeManager(blocker) {
  const holders = new Map(); // key -> { display: bool, reason: string, order: number }
  let seq = 0;
  let systemId = null;
  let displayId = null;

  function anyHolder() {
    return holders.size > 0;
  }

  function anyDisplay() {
    for (const h of holders.values()) if (h.display) return true;
    return false;
  }

  function primaryReason() {
    // Report the most recently added holder's reason.
    let latest = null;
    for (const h of holders.values()) {
      if (!latest || h.order > latest.order) latest = h;
    }
    return latest ? latest.reason : null;
  }

  function apply() {
    // System sleep prevention.
    if (anyHolder()) {
      if (systemId === null || !blocker.isStarted(systemId)) {
        systemId = blocker.start('prevent-app-suspension');
      }
    } else if (systemId !== null && blocker.isStarted(systemId)) {
      blocker.stop(systemId);
      systemId = null;
    }
    // Display sleep prevention.
    if (anyDisplay()) {
      if (displayId === null || !blocker.isStarted(displayId)) {
        displayId = blocker.start('prevent-display-sleep');
      }
    } else if (displayId !== null && blocker.isStarted(displayId)) {
      blocker.stop(displayId);
      displayId = null;
    }
  }

  return {
    add(key, opts = {}) {
      holders.set(key, {
        display: !!opts.display,
        reason: opts.reason || 'Task running',
        order: ++seq
      });
      apply();
    },
    remove(key) {
      if (holders.has(key)) {
        holders.delete(key);
        apply();
      }
    },
    has(key) {
      return holders.has(key);
    },
    clear() {
      holders.clear();
      apply();
    },
    state() {
      return {
        active: anyHolder(),
        keepDisplay: anyDisplay(),
        reason: primaryReason(),
        holders: Array.from(holders.keys()),
        systemBlockerActive: systemId !== null && blocker.isStarted(systemId),
        displayBlockerActive: displayId !== null && blocker.isStarted(displayId)
      };
    }
  };
}

module.exports = { createAwakeManager };
