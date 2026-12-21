// Auto-read: for each terminal it's on in, follows the agent's session file and feeds each answer to
// the reading as it's written; the person's next message stops it, the end of the agent's turn (its
// status no longer "working") ends it, and an agent that waits for the person ("blocked") says what
// for. Which terminals it's on in is kept in auto.json.
import { execFile } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { fromScreen } from "./screen.mjs";
import { entryOf, sessionOf } from "./sessions.mjs";
import { guessLang } from "./speech.mjs";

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
          continue;
        }
        w.tools = e.tools;
        if (!e.text) continue;
        w.said = e.text;
        this.speech.feed(String(e.id), e.text, false, this.settings());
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
      const state = t.status?.state;
      const working = state === "working";
      // Only a change seen here: right after a start the question isn't read yet.
      if (state === "blocked" && w.state && w.state !== "blocked") {
        this.read();
        const { text, lang } = waitingFor(w.tools ?? [], w.said ?? "", fromScreen(await this.screen(address)));
        this.log(`auto-read: ${address} waits (${lang}): ${text}`);
        this.speech.announce(text, this.settings(), lang);
      }
      if (w.working && !working) {
        this.read();
        this.speech.turnEnd();
      }
      w.working = working;
      w.state = state;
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

  screen(address) {
    return new Promise((resolve) => execFile(this.hc, ["read", address], { timeout: 5000 }, (err, out) => resolve(err ? "" : out)));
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

const WAITING = {
  fr: { ask: "J'ai une question.", or: "ou", q: " ?", for: "J'attends ta permission pour", other: "J'attends ta réponse.",
    tools: { Bash: "lancer une commande", Edit: "modifier un fichier", MultiEdit: "modifier un fichier", Write: "écrire un fichier",
      NotebookEdit: "modifier un notebook", WebFetch: "ouvrir une page web", WebSearch: "faire une recherche web", other: "utiliser un outil" } },
  en: { ask: "I have a question.", or: "or", q: "?", for: "I need your permission to", other: "I'm waiting for your answer.",
    tools: { Bash: "run a command", Edit: "edit a file", MultiEdit: "edit a file", Write: "write a file",
      NotebookEdit: "edit a notebook", WebFetch: "open a web page", WebSearch: "search the web", other: "use a tool" } },
};

/** What an agent waiting for the person says: its question and the choices, or the permission it needs,
 *  from its session (`tools`) or else from its screen (`seen`, screen.mjs). */
export function waitingFor(tools, said, seen = null) {
  let ask = tools.find((t) => t.name === "AskUserQuestion");
  if (!ask && seen?.question) ask = { name: "AskUserQuestion", input: { questions: [{ question: seen.question, options: seen.choices.map((label) => ({ label })) }] } };
  if (!ask && seen?.permission) tools = [...tools, { name: seen.permission }];
  const qs = Array.isArray(ask?.input?.questions) ? ask.input.questions : [];
  const lang = guessLang(qs.length ? qs.map((q) => String(q?.question ?? "")).join(" ") : said);
  const w = WAITING[lang] ?? WAITING.en;
  return { text: say(w, ask, qs, tools), lang };
}

function say(w, ask, qs, tools) {
  if (ask) {
    const said = qs.map((q) => {
      const labels = (Array.isArray(q?.options) ? q.options : []).map((o) => String(o?.label ?? "").replace(/\s*\([^)]*\)\s*$/, "")).filter(Boolean);
      const choices = labels.length > 1 ? ` ${labels.slice(0, -1).join(", ")} ${w.or} ${labels.at(-1)}${w.q}` : "";
      return `${String(q?.question ?? "").trim()}${choices}`;
    });
    return [w.ask, ...said].join(" ").replace(/`([^`]*)`/g, "$1").replace(/[#*_]/g, "");
  }
  const tool = tools.at(-1);
  if (!tool) return w.other;
  return `${w.for} ${w.tools[tool.name] ?? w.tools.other}.`;
}
