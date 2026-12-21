// What a waiting agent asks, read off its screen (`hc read`): Claude Code writes its question to the
// session file only once answered (#2). Its dialogs sit under the last ─── rule: a question, numbered
// choices (each maybe with an indented description), and a key hint at the bottom.
const RULE = /^\s*[─━]{10,}\s*$/;
const CHOICE = /^\s*(?:❯\s*)?\d+\.\s+(.+?)\s*$/;
const HINT = /\b(to navigate|to select|to confirm|to cancel|esc to)\b/i;
const FREE = /^(type something|chat about this|no, and tell)/i;
/** A permission dialog's first line: the tool it's for. */
const TOOLS = [[/bash|command/i, "Bash"], [/edit|update/i, "Edit"], [/write|create/i, "Write"], [/fetch/i, "WebFetch"], [/search/i, "WebSearch"]];

/** {question, choices} for a question, {permission: tool} for a permission, or null. */
export function fromScreen(screen) {
  const lines = String(screen).split("\n");
  const start = lines.findLastIndex((l) => RULE.test(l));
  if (start < 0) return null;
  const body = lines.slice(start + 1).map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() && !HINT.test(l));
  const first = body.findIndex((l) => CHOICE.test(l));
  if (first < 0) return null;
  const before = body.slice(0, first).map((l) => l.trim());
  const choices = body.slice(first).filter((l) => CHOICE.test(l)).map((l) => label(l.match(CHOICE)[1])).filter((c) => c && !FREE.test(c));
  const question = before.findLast((l) => l.endsWith("?")) ?? before.at(-1) ?? "";
  if (/^do you want to/i.test(question)) {
    const head = before[0] ?? "";
    return { permission: TOOLS.find(([re]) => re.test(head))?.[1] ?? "other" };
  }
  return question ? { question, choices } : null;
}

/** A choice as said: no "(Recommended)", nothing after its first comma. */
const label = (c) => c.replace(/\s*\([^)]*\)/g, "").split(",")[0].trim();
