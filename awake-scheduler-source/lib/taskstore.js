'use strict';

// Persistent store for all tasks (scheduled and historical). File access is
// injected so it can be unit tested against a temp file or a fake.

const OUTPUT_CAP = 200 * 1024; // cap stored output per task (bytes)

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
}

class TaskStore {
  constructor(filePath, fsImpl) {
    this.filePath = filePath;
    this.fs = fsImpl;
    this.tasks = [];
  }

  load() {
    try {
      if (this.fs.existsSync(this.filePath)) {
        const raw = JSON.parse(this.fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(raw.tasks)) this.tasks = raw.tasks;
      }
    } catch (e) {
      this.tasks = [];
    }
    return this.tasks;
  }

  save() {
    try {
      this.fs.writeFileSync(this.filePath, JSON.stringify({ tasks: this.tasks }, null, 2), 'utf8');
      return true;
    } catch (e) {
      return false;
    }
  }

  all() {
    return this.tasks;
  }

  get(id) {
    return this.tasks.find((t) => t.id === id) || null;
  }

  add(task) {
    if (!task.id) task.id = makeId(task.type || 'task');
    if (!task.createdAt) task.createdAt = Date.now();
    this.tasks.push(task);
    this.save();
    return task;
  }

  update(id, patch) {
    const t = this.get(id);
    if (!t) return null;
    Object.assign(t, patch);
    this.save();
    return t;
  }

  appendOutput(id, chunk) {
    const t = this.get(id);
    if (!t) return null;
    t.output = (t.output || '') + chunk;
    if (t.output.length > OUTPUT_CAP) t.output = t.output.slice(-OUTPUT_CAP);
    // Note: caller decides when to persist to avoid excessive disk writes.
    return t;
  }

  remove(id) {
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((t) => t.id !== id);
    if (this.tasks.length !== before) this.save();
    return this.tasks.length !== before;
  }
}

module.exports = { TaskStore, makeId, OUTPUT_CAP };
