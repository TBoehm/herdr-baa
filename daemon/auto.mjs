// Auto-read: for each terminal it's on in, follows the agent's session file and feeds each answer to
// the reading as it's written; the person's next message stops it, the end of the agent's turn (its
// status no longer "working") ends it. Which terminals it's on in is kept in auto.json.
import { execFile } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { entryOf, sessionOf } from "./sessions.mjs";

const READ_EVERY_MS = 400;
const STATUS_EVERY_MS = 1000;

export class AutoReader {
  constructor({ speech, settings, log, file, hc }) {
    Object.assign(this, { speech, settings, log, file, hc });
    this.on = new Map(); // address → {kind, file, offset, rest, working}
  }

  start() {
    let saved = [];
    try {
      saved = JSON.parse(readFileSync(this.file, "utf8")).terminals ?? [];
    } catch {}
    for (const address of saved) this.on.set(address, { kind: null, file: null, offset: 0, rest: "", working: false });
    setInterval(() => this.read(), READ_EVERY_MS).unref();
    setInterval(() => void this.status(), STATUS_EVERY_MS).unref();
    void this.status();
  }

  get active() {
    return this.on.size > 0;
  }

  /** Turns it on or off in terminal `t` (`hc get --json`). Returns whether it's on now. */
  toggle(t) {
    const address = t?.address;
    if (!address) throw new Error("No terminal to read");
    if (this.on.has(address)) {
      this.on.delete(address);
      this.save();
      if (!this.on.size) this.speech.stop();
      return false;
    }
    const w = { kind: null, file: null, offset: 0, rest: "", working: t.status?.state === "working" };
    const err = this.follow(w, t);
    if (err) throw new Error(err);
    this.on.set(address, w);
    this.save();
    return true;
  }

  /** Points `w` at the session `t` writes now; what's already in it isn't read. */
  follow(w, t) {
    const s = sessionOf(t);
    if (!s.kind) return s.error;
    if (s.file !== w.file) Object.assign(w, { kind: s.kind, file: s.file, offset: s.file ? size(s.file) : 0, rest: "" });
    return null;
  }

  read() {
    for (const w of this.on.values()) {
      if (!w.file) continue;
      let lines;
      try {
        lines = this.newLines(w);
      } catch {
        continue;
      }
      for (const line of lines) {
        let d;
        try {
          d = JSON.parse(line);
        } catch {
          continue;
        }
        const e = entryOf(w.kind, d);
        if (!e) continue;
        if (e.user) {
          this.speech.interrupt();
          this.speech.prewarm(this.settings());
        }
        else this.speech.feed(String(e.id), e.text, false, this.settings());
      }
    }
  }

  newLines(w) {
    const end = size(w.file);
    if (end < w.offset) w.offset = end; // rewritten
    if (end === w.offset) return [];
    const fd = openSync(w.file, "r");
    try {
      const buf = Buffer.alloc(end - w.offset);
      readSync(fd, buf, 0, buf.length, w.offset);
      w.offset = end;
      const all = (w.rest + buf.toString("utf8")).split("\n");
      w.rest = all.pop() ?? "";
      return all.filter(Boolean);
    } finally {
      closeSync(fd);
    }
  }

  async status() {
    for (const [address, w] of this.on) {
      const t = await this.get(address);
      if (!t || t.state !== "live") {
        this.on.delete(address);
        this.save();
        this.log(`auto-read: ${address} is gone`);
        continue;
      }
      this.follow(w, t);
      const working = t.status?.state === "working";
      if (w.working && !working) {
        this.read();
        this.speech.turnEnd();
      }
      w.working = working;
    }
  }

  get(address) {
    return new Promise((resolve) => {
      execFile(this.hc, ["get", address, "--json"], { timeout: 5000 }, (err, out) => {
        if (err) return resolve(null);
        try {
          resolve(JSON.parse(out));
        } catch {
          resolve(null);
        }
      });
    });
  }

  save() {
    const tmp = `${this.file}.${process.pid}`;
    writeFileSync(tmp, JSON.stringify({ terminals: [...this.on.keys()] }) + "\n");
    renameSync(tmp, this.file);
  }
}

function size(f) {
  try {
    return statSync(f).size;
  } catch {
    return 0;
  }
}
