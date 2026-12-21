// Where an agent running in a terminal writes its conversation, and what a line of it says:
// Claude Code by its process (~/.claude/sessions/<pid>.json names the session), Pi by its folder
// (the session written last there), any other by the `--session <file>.jsonl` it was started with.
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const HOME = homedir();

/** `t`: the terminal as `hc get --json` describes it. Its session file and its kind, or why there's none. */
export function sessionOf(t) {
  const fg = t?.foreground ?? {};
  const app = String(t?.status?.app ?? "");
  const program = basename(String(fg.argv?.[0] ?? ""));
  const cwd = fg.cwd ?? t?.cwd ?? null;
  const at = fg.argv?.indexOf("--session") ?? -1;
  if (at >= 0 && String(fg.argv[at + 1]).endsWith(".jsonl")) return { kind: "claude", file: fg.argv[at + 1] };
  if (app === "claude-code" || app === "claude" || program === "claude") return { kind: "claude", file: claudeFile(fg.pid, cwd) };
  if (app === "pi" || program === "pi") return { kind: "pi", file: piFile(cwd) };
  return { kind: null, file: null, error: `Reading aloud knows Claude Code and Pi, not ${program || app || "this program"} yet` };
}

/** A session line as the reading needs it: the person wrote ({ user: true }), the agent wrote
 *  ({ id, text, tools }: its text, and the tools it called), or null. */
export function entryOf(kind, d) {
  if (kind === "claude") {
    if (d.isSidechain || d.isMeta) return null;
    const c = d.message?.content;
    if (d.type === "user") return typeof c === "string" || (Array.isArray(c) && c.some((b) => b?.type === "text")) ? { user: true } : null;
    if (d.type !== "assistant" || !Array.isArray(c)) return null;
    const text = c.filter((b) => b?.type === "text" && b.text?.trim()).map((b) => b.text).join("\n\n");
    const tools = c.filter((b) => b?.type === "tool_use").map((b) => ({ name: String(b.name ?? ""), input: b.input ?? {} }));
    return text || tools.length ? { id: d.uuid ?? d.message?.id, text, tools } : null;
  }
  if (kind === "pi") {
    const m = d.type === "message" ? d.message : null;
    if (m?.role === "user") return { user: true };
    if (m?.role !== "assistant" || !Array.isArray(m.content)) return null;
    const text = m.content.filter((b) => b?.type === "text" && b.text?.trim()).map((b) => b.text).join("\n\n");
    const tools = m.content.filter((b) => b?.type === "toolCall").map((b) => ({ name: String(b.name ?? ""), input: b.arguments ?? {} }));
    return text || tools.length ? { id: d.id, text, tools } : null;
  }
  return null;
}

function claudeFile(pid, cwd) {
  try {
    const sid = JSON.parse(readFileSync(join(HOME, ".claude/sessions", `${pid}.json`), "utf8")).sessionId;
    const root = join(HOME, ".claude/projects");
    for (const dir of readdirSync(root)) {
      const f = join(root, dir, `${sid}.jsonl`);
      if (isFile(f)) return f;
    }
  } catch {}
  return latest(join(HOME, ".claude/projects", String(cwd ?? "").replace(/[^A-Za-z0-9]/g, "-")), ".jsonl");
}

function piFile(cwd) {
  const root = join(HOME, ".pi/agent/sessions");
  let file = null;
  let at = 0;
  for (const p of new Set([cwd, realpath(cwd)].filter(Boolean))) {
    const f = latest(join(root, `--${p.replace(/^\//, "").replace(/\//g, "-")}--`), ".jsonl");
    const m = f ? statSync(f).mtimeMs : 0;
    if (m > at) [file, at] = [f, m];
  }
  return file;
}

/** The file ending in `ext` written last in `dir`. */
function latest(dir, ext) {
  let best = null;
  let at = 0;
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(ext)) continue;
      const m = statSync(join(dir, f)).mtimeMs;
      if (m > at) [best, at] = [join(dir, f), m];
    }
  } catch {}
  return best;
}

function isFile(f) {
  try {
    return statSync(f).isFile();
  } catch {
    return false;
  }
}

function realpath(p) {
  try {
    return p ? realpathSync(p) : null;
  } catch {
    return null;
  }
}
