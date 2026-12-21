// The words a dictation is likely to hold, for whisper's prompt: the project's name, branch and recently
// changed files, the names and acronyms of the agent's conversation, and the person's own list
// (settings.json's dictation.vocabulary), in that order: past 30 s whisper keeps only the prompt's end.
import { execFile } from "node:child_process";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { basename } from "node:path";
import { entryOf, sessionOf } from "./sessions.mjs";

const SESSION_TAIL_BYTES = 1_000_000;
const FROM_SESSION = 15;
const FROM_FILES = 5;
const MAX_CHARS = 700;

/** `address`: the terminal dictated into. Never rejects: what can't be read is left out. */
export async function vocabulary(hc, address, own) {
  const t = address ? await run(hc, ["get", address, "--json"]).then(JSON.parse, () => null) : null;
  const cwd = t?.foreground?.cwd ?? t?.cwd ?? null;
  const [repo, branch, files] = cwd
    ? await Promise.all([
        run("git", ["-C", cwd, "rev-parse", "--show-toplevel"]).then((p) => basename(p.trim()), () => null),
        run("git", ["-C", cwd, "branch", "--show-current"]).then((b) => b.trim(), () => null),
        run("git", ["-C", cwd, "log", "-n", "20", "--name-only", "--pretty=format:"]).then(recentFiles, () => []),
      ])
    : [null, null, []];
  const words = [...fromSession(t), ...files, branch, repo, ...(Array.isArray(own) ? own : String(own ?? "").split(","))];
  const seen = new Set();
  const out = [];
  for (const w of words.reverse()) {
    const k = String(w ?? "").trim();
    if (!k || seen.has(k.toLowerCase())) continue;
    seen.add(k.toLowerCase());
    out.unshift(k);
  }
  let text = out.join(", ");
  if (text.length > MAX_CHARS) text = text.slice(text.indexOf(", ", text.length - MAX_CHARS) + 2);
  return text;
}

function recentFiles(log) {
  const names = log.split("\n").filter(Boolean).map((p) => basename(p));
  return [...new Set(names)].slice(0, FROM_FILES).reverse();
}

/** Identifiers (camelCase, kebab-case, dotted), acronyms and capitalized names, the commonest last. */
function fromSession(t) {
  let text = "";
  try {
    const s = sessionOf(t);
    if (!s.file) return [];
    for (const line of tail(s.file).split("\n")) {
      try {
        const d = JSON.parse(line);
        text += ` ${entryOf(s.kind, d)?.text ?? said(s.kind, d)}`;
      } catch {}
    }
  } catch {
    return [];
  }
  const count = new Map();
  const add = (w) => w.length <= 40 && count.set(w, (count.get(w) ?? 0) + 1);
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_/~.-])\p{L}[\p{L}\p{N}_]*(?:[.-][\p{L}\p{N}_]+)*(?![\p{L}\p{N}_/])/gu)) {
    if (/[a-z][A-Z]|[\p{L}\p{N}][._][\p{L}\p{N}]|^[a-z0-9]+(?:-[a-z0-9]+)+$|^[A-Z]{2,}\d*$/u.test(m[0])) add(m[0]);
  }
  for (const m of text.matchAll(/(?<=[\p{Ll}\p{N},;] )\p{Lu}\p{Ll}+(?![\p{L}-])/gu)) add(m[0]);
  return [...count].sort((a, b) => a[1] - b[1]).slice(-FROM_SESSION).map(([w]) => w);
}

/** What the person wrote, from a session line (entryOf only says they wrote). */
function said(kind, d) {
  const c = kind === "claude" ? (d.type === "user" ? d.message?.content : null) : d.type === "message" && d.message?.role === "user" ? d.message.content : null;
  if (typeof c === "string") return c;
  return Array.isArray(c) ? c.filter((b) => b?.type === "text").map((b) => b.text).join(" ") : "";
}

function tail(file) {
  const size = statSync(file).size;
  const n = Math.min(size, SESSION_TAIL_BYTES);
  const buf = Buffer.alloc(n);
  const fd = openSync(file, "r");
  try {
    readSync(fd, buf, 0, n, size - n);
  } finally {
    closeSync(fd);
  }
  const s = buf.toString("utf8");
  return n < size ? s.slice(s.indexOf("\n") + 1) : s;
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 3000, maxBuffer: 1 << 20 }, (err, out) => (err ? reject(err) : resolve(out)));
  });
}
