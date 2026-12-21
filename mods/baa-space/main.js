// baa-space: keys.json binds Space in terminals to this overlay (an invisible window: a dialog
// would dim the whole window on every space). It takes the keyboard at once; a short press gives
// the terminal its space and then the keys typed meanwhile, in order, and a hold in an agent's
// terminal is dictation: baa-dictation writes it into the agent's input until Space is released,
// and this keeps the keyboard until the final text is in, so keys typed meanwhile come after it.
// Kept small on purpose: if this mod breaks, no terminal gets a space (see README).

import { View, div } from "gpui-kit";
import { agents, checking, closeOverlay, exec, focused, openOverlay, props, run, setShared, shared } from "herdr";

const HOLD_MS = 300;
/** A hold whose repeats stopped this long ago ended, even without its key-up. */
const LOST_UP_MS = 400;
/** Keys typed after the release wait at most this long for the dictation's text. */
const FINISH_WAIT_MS = 30000;
const HOLD = "herdr-baa.hold";
const PRINTABLE_ASCII = /^[\x20-\x7e]$/;

export default class VoiceSpace extends View {
  init(_props, cx) {
    if (checking()) return;
    this.state = "pending"; // pending | hold | finishing | passing | done
    this.out = []; // what the terminal gets, in order: "space" or a key event
    this.target = focused()?.terminal ?? null;
    const t = this.target;
    this.agent = Boolean(t) && agents().some((a) => a.address === t || a.address.endsWith(`/${t}`));
    // No dictation outside agents: the space goes at once and the terminal keeps the focus, so its cursor doesn't blink.
    if (!this.agent) {
      this.state = "done";
      run("terminal.send_key", { keys: "space", terminal: t });
      return closeOverlay(props()?.overlay);
    }
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(HOLD_MS, (cx) => {
      if (this.state === "pending") this.held(cx);
    });
    cx.timer.every(100, (cx) => {
      if (this.state === "hold" && Date.now() - this.last > LOST_UP_MS) this.release("up");
      if (this.state === "finishing" && (this.written() || Date.now() > this.until)) this.flush(cx);
    });
  }

  held(cx) {
    if (!this.agent) return this.pass(cx);
    this.state = "hold";
    this.last = Date.now() + 600; // the first repeat comes after the OS's delay
    this.id = `${Date.now()}`;
    setShared(HOLD, { id: this.id, target: this.target, phase: "down" });
    openOverlay({ mod: "baa-dictation", kind: "window", frame: "none", width: 1, height: 1 });
  }

  // The space, then every key typed until the terminal has them all; this keeps the keyboard
  // meanwhile, so a key typed during a paste waits its turn.
  pass(cx) {
    this.out.unshift("space");
    this.flush(cx);
  }

  flush(cx) {
    this.state = "passing";
    cx.spawn(async () => {
      while (this.out.length) {
        const next = this.out.shift();
        const text = typed(next);
        if (text === null) {
          run("terminal.send_key", { keys: next === "space" ? "space" : next.keystroke, terminal: this.target });
          continue;
        }
        let all = text;
        while (this.out.length && typed(this.out[0]) !== null) all += typed(this.out.shift());
        await paste(all);
      }
      this.leave();
    });
  }

  release(phase) {
    if ((this.state !== "hold" && this.state !== "finishing") || this.written()) return;
    setShared(HOLD, { id: this.id, target: this.target, phase });
    this.state = "finishing";
    this.until = Date.now() + FINISH_WAIT_MS;
  }

  /** baa-dictation put its final text in (or nothing). */
  written() {
    const h = shared(HOLD);
    return h?.id === this.id && h.phase === "done";
  }

  leave() {
    this.state = "done";
    if (this.target) run("pane.focus", { terminal: this.target });
    closeOverlay(props()?.overlay);
  }

  down(e, cx) {
    cx.stop_propagation();
    if (this.state === "pending") {
      if (e.key === "space") return this.held(cx);
      this.out.push(e);
      return this.pass(cx);
    }
    if (this.state === "passing") return void this.out.push(e.key === "space" ? "space" : e);
    if (this.state === "finishing") {
      if (e.key === "escape" && !this.out.length) return this.release("cancel");
      return void this.out.push(e.key === "space" ? "space" : e);
    }
    if (this.state === "hold") {
      if (e.key === "space") this.last = Date.now();
      else if (e.key === "escape") this.release("cancel");
    }
  }

  up(e, cx) {
    if (e.key !== "space") return;
    if (this.state === "pending") this.pass(cx);
    else if (this.state === "hold") this.release("up");
  }

  render() {
    if (!this.handle) return div();
    return div().id("baa-space").size_full().track_focus(this.handle)
      .on_key_down((e, cx) => this.down(e, cx))
      .on_key_up((e, cx) => this.up(e, cx));
  }
}

/** The text of a key Herdr can't send by name (é, ç, €…), else null. */
function typed(e) {
  if (e === "space" || !e.key_char || PRINTABLE_ASCII.test(e.key_char)) return null;
  const m = e.modifiers ?? {};
  return m.control || m.platform ? null : e.key_char;
}

/** Into the focused terminal, through the clipboard, whose text comes back after. */
async function paste(text) {
  const copy = (t) => exec("sh", ["-c", 'printf %s "$1" | LC_ALL=en_US.UTF-8 pbcopy', "sh", t]);
  try {
    const old = await exec("sh", ["-c", "LC_ALL=en_US.UTF-8 pbpaste"]);
    await copy(text);
    run("terminal.paste", {});
    if (old.stdout) await copy(old.stdout);
  } catch {}
}
